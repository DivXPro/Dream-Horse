export const ACCENT_COLORS = ['default', 'blue', 'purple'] as const
type AccentColor = (typeof ACCENT_COLORS)[number]

const STORAGE_KEY = 'dreamloom-accent-color'

function parseAccentColor(value: string | null | undefined): AccentColor {
  return ACCENT_COLORS.find((color) => color === value) ?? 'default'
}

export function getAccentColor(): AccentColor {
  return parseAccentColor(document.documentElement.dataset.accentColor)
}

export function initializeAccentColor() {
  try {
    applyAccentColor(parseAccentColor(localStorage.getItem(STORAGE_KEY)))
  } catch {
    applyAccentColor('default')
  }
}

function applyAccentColor(color: AccentColor) {
  if (color === 'default') delete document.documentElement.dataset.accentColor
  else document.documentElement.dataset.accentColor = color
}

export function saveAccentColor(color: AccentColor) {
  applyAccentColor(color)
  try {
    localStorage.setItem(STORAGE_KEY, color)
  } catch {
    // The current page can still use the selected color when storage is unavailable.
  }
}
