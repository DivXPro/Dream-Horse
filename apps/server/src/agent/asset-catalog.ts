import { and, desc, eq } from 'drizzle-orm'
import type { AssetCatalog } from '@dreamloom/agent-runtime/agent/tools/registry'
import type { Db } from '../db/index.js'
import { assets } from '../db/schema.js'
import { isAssetType } from '../storage/assets.js'
import { dramaRoleFor } from '../tenancy.js'

export function createAssetCatalog(db: Db, dramaId: string, userId: string): AssetCatalog {
  return async ({ id, type, limit }) => {
    if (!(await dramaRoleFor(db, dramaId, userId))) throw new Error(`drama not found: ${dramaId}`)
    if (type !== undefined && !isAssetType(type)) throw new Error(`unknown asset type "${type}"`)

    const rows = await db.select({
      id: assets.id,
      type: assets.type,
      mimeType: assets.mimeType,
      width: assets.width,
      height: assets.height,
      createdAt: assets.createdAt,
    }).from(assets)
      .where(and(eq(assets.dramaId, dramaId),
        id === undefined ? undefined : eq(assets.id, id),
        type === undefined ? undefined : eq(assets.type, type),
      ))
      .orderBy(desc(assets.createdAt))
      .limit(limit ?? 20)
    return rows.map((row) => ({
      ...row,
      url: `/api/dramas/${encodeURIComponent(dramaId)}/assets/${encodeURIComponent(row.id)}`,
    }))
  }
}
