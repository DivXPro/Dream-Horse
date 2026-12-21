import Database, { type Options } from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import * as schema from './schema.js'

/** `new URL(...).pathname` on Windows yields `/D:/path/...`; strip the drive prefix slash. */
function normalizeMigrationsFolder(folder: string): string {
  return /^\/[A-Za-z]:[\\/]/.test(folder) ? folder.slice(1) : folder
}

function openSqlite(path: string, options?: Options) {
  const nativeBinding = process.env.BETTER_SQLITE3_BINDING
  return new Database(path, { ...options, ...(nativeBinding ? { nativeBinding } : {}) })
}

export async function backupSqlite(source: string, destination: string): Promise<void> {
  const sqlite = openSqlite(source, { readonly: true, fileMustExist: true })
  try {
    await sqlite.backup(destination)
  } finally {
    sqlite.close()
  }
}

// SQLite holds the exclusive lock until close and releases it on process exit,
// including after a crash. The lock database lives beside the root selection.
export function lockLocalDataRoot(path: string): () => void {
  const sqlite = openSqlite(path, { timeout: 0 })
  try {
    sqlite.pragma('locking_mode = EXCLUSIVE')
    sqlite.pragma('user_version = 1')
  } catch (error) {
    sqlite.close()
    if ((error as { code?: string }).code === 'SQLITE_BUSY') {
      throw new Error('The data root is already in use by another DreamHorse instance.', { cause: error })
    }
    throw error
  }
  return () => sqlite.close()
}

/**
 * 数据库工厂:按连接串 scheme 分派方言——单机形态是 sqlite 文件/:memory:,
 * SaaS 形态换成 postgres://(目标 Postgres:MySQL 没有 drizzle 的
 * onConflictDoUpdate,见 docs/standalone-saas-compatibility.md)。
 * 环境差异只许收口在这里,业务代码一律用 drizzle 可移植子集
 * (await 查询;禁 .run()/.get()/.all() 这类 better-sqlite3 同步专有 API)。
 */
export function createDb(dbPath: string, migrationsFolder: string) {
  if (dbPath.startsWith('postgres://') || dbPath.startsWith('postgresql://')) {
    // SaaS 形态落地时在此接入 drizzle-orm/node-postgres + 对应 migrator。
    throw new Error(`postgres 方言尚未实现,无法连接: ${dbPath.replace(/\/\/[^@]*@/, '//***@')}`)
  }
  // BETTER_SQLITE3_BINDING:指向为宿主 ABI 编译的 better_sqlite3.node 绝对路径。
  // 桌面宿主(Electron)与仓库内 Node 的 ABI 不同,宿主会预编译独立副本并经
  // 此环境变量注入;未设置时走 better-sqlite3 默认的绑定解析。
  const sqlite = openSqlite(dbPath)
  sqlite.pragma('journal_mode = WAL')
  // better-sqlite3 默认关闭外键;声明了 ON DELETE cascade 的表(如 agent_messages)依赖它。
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: normalizeMigrationsFolder(migrationsFolder) })
  return db
}
export type Db = ReturnType<typeof createDb>

type WriteStatement = { prepare(): { execute(): { sync(): unknown } } }
type WriteGuard = { prepare(): { execute(): { sync(): readonly unknown[] } } }

export async function writeDbBatch(db: Db, guard: WriteGuard, statements: WriteStatement[]): Promise<boolean> {
  return db.transaction(() => {
    if (guard.prepare().execute().sync().length === 0) return false
    for (const statement of statements) statement.prepare().execute().sync()
    return true
  })
}

export function closeDb(db: Db): void {
  const client = (db as { $client?: { open: boolean; close: () => void } }).$client
  if (client?.open) client.close()
}
