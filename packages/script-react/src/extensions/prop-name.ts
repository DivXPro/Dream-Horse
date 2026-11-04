import type { EntityDictionary, PropId } from '@dreamloom/script-core'

/**
 * 道具名的唯一解析口径(与 script-core 的 `resolveInlineMentionText` 一致):
 * 实体字典里的最新名优先;道具已删除或字典缺失时回退到引用节点里保存的
 * `name` 快照,保证文本始终可读且渲染结果确定。
 */
export function resolvePropName(
  dictionary: EntityDictionary | undefined,
  propId: PropId,
  snapshotName: string,
): string {
  return dictionary?.getProp(propId)?.name ?? snapshotName
}
