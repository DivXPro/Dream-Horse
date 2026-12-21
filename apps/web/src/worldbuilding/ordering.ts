import type { WorldbuildingSetting } from '@dreamloom/script-core'

export function sortWorldbuildingSettings(settings: readonly WorldbuildingSetting[]): WorldbuildingSetting[] {
  return [...settings].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

export function moveWorldbuildingSetting(
  settings: readonly WorldbuildingSetting[],
  id: string,
  direction: 'up' | 'down',
): WorldbuildingSetting[] {
  const ordered = sortWorldbuildingSettings(settings)
  const from = ordered.findIndex((item) => item.id === id)
  const to = direction === 'up' ? from - 1 : from + 1
  if (from < 0 || to < 0 || to >= ordered.length) {
    return ordered.map((item, index) => ({ ...item, sortOrder: index }))
  }
  const [moved] = ordered.splice(from, 1)
  ordered.splice(to, 0, moved!)
  return ordered.map((item, index) => ({ ...item, sortOrder: index }))
}

export function moveWorldbuildingSettingTo(
  settings: readonly WorldbuildingSetting[],
  activeId: string,
  overId: string,
): WorldbuildingSetting[] {
  const ordered = sortWorldbuildingSettings(settings)
  const from = ordered.findIndex((item) => item.id === activeId)
  const to = ordered.findIndex((item) => item.id === overId)
  if (from < 0 || to < 0 || from === to) {
    return ordered.map((item, index) => ({ ...item, sortOrder: index }))
  }
  const [moved] = ordered.splice(from, 1)
  ordered.splice(to, 0, moved!)
  return ordered.map((item, index) => ({ ...item, sortOrder: index }))
}
