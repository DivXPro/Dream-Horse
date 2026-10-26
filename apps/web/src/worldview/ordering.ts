import type { WorldSetting } from '@dreamloom/script-core'

export function sortWorldSettings(settings: readonly WorldSetting[]): WorldSetting[] {
  return [...settings].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

export function moveWorldSetting(
  settings: readonly WorldSetting[],
  id: string,
  direction: 'up' | 'down',
): WorldSetting[] {
  const ordered = sortWorldSettings(settings)
  const from = ordered.findIndex((item) => item.id === id)
  const to = direction === 'up' ? from - 1 : from + 1
  if (from < 0 || to < 0 || to >= ordered.length) {
    return ordered.map((item, index) => ({ ...item, sortOrder: index }))
  }
  const [moved] = ordered.splice(from, 1)
  ordered.splice(to, 0, moved!)
  return ordered.map((item, index) => ({ ...item, sortOrder: index }))
}

export function moveWorldSettingTo(
  settings: readonly WorldSetting[],
  activeId: string,
  overId: string,
): WorldSetting[] {
  const ordered = sortWorldSettings(settings)
  const from = ordered.findIndex((item) => item.id === activeId)
  const to = ordered.findIndex((item) => item.id === overId)
  if (from < 0 || to < 0 || from === to) {
    return ordered.map((item, index) => ({ ...item, sortOrder: index }))
  }
  const [moved] = ordered.splice(from, 1)
  ordered.splice(to, 0, moved!)
  return ordered.map((item, index) => ({ ...item, sortOrder: index }))
}
