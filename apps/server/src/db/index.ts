import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import * as schema from './schema.js'

export function createDb(dbPath: string, migrationsFolder: string) {
  const sqlite = new Database(dbPath)
  sqlite.pragma('journal_mode = WAL')
  // better-sqlite3 默认关闭外键;声明了 ON DELETE cascade 的表(如 agent_messages)依赖它。
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder })
  return db
}
export type Db = ReturnType<typeof createDb>
