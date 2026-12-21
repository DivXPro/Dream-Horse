/**
 * @mention tag 悬停卡片共享一个互斥会话:同一时刻只允许一张卡片存在。
 * hover 只在没有任何卡片打开时才弹出;点击 tag 则接管会话(先关闭上一张
 * 卡片再固定自己);关闭(外点/Escape/滚动/再次点击)后其他 tag 才能再次
 * hover 弹出。模块级状态——同一页面上的多个编辑器共享同一会话。
 */
let activeClose: (() => void) | null = null

/** 是否有别的卡片正开着(self 用于排除自己,避免误判)。 */
export function hasOpenMentionCard(self: () => void): boolean {
  return activeClose !== null && activeClose !== self
}

/** 成为当前打开的卡片;已有别的卡片开着时先关掉它。 */
export function openMentionCardSession(self: () => void): void {
  if (activeClose !== null && activeClose !== self) activeClose()
  activeClose = self
}

/** 释放会话;不是持有者时无副作用(接管流程中旧卡片晚一步释放)。 */
export function closeMentionCardSession(self: () => void): void {
  if (activeClose === self) activeClose = null
}
