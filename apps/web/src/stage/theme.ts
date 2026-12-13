import type { CameraStudioTheme } from '@dreamerbird/camera-studio'

// Camera Studio reads this config at boot. CSS variables follow the host appearance.
export const stageTheme: CameraStudioTheme = {
  surface: 'var(--card)',
  raisedSurface: 'var(--popover)',
  recessedSurface: 'var(--background)',
  inputBackground: 'var(--secondary)',
  border: 'var(--border)',
  text: 'var(--foreground)',
  secondaryText: 'var(--secondary-foreground)',
  mutedText: 'var(--muted-foreground)',
  accent: 'var(--primary)',
  hoverBackground: 'var(--fill-hover)',
  selectedBackground: 'var(--fill-selected)',
  // Studio also uses this color behind the text of draggable number inputs.
  selectedBorder: 'color-mix(in srgb, var(--outline-active) 45%, var(--card))',
}

export function observeStageTimelineTheme(container: HTMLElement) {
  const style = container.ownerDocument.createElement('style')
  style.textContent = `
    [data-sequence-editor-tracks] span:is(.full-unit, .sub-unit),
    [data-sequence-editor-tracks] div[style*="transform: translate3d(calc("],
    [data-panel-id="sequenceEditor"] span:has(> span[title][aria-disabled]),
    div:has(> div > button[title] + span):has(> div > button[title] + button[title] + button[title]) > span {
      color: var(--accent-action, var(--primary));
    }
  `

  const apply = () => {
    const shadow = container.querySelector('#theatrejs-studio-root')?.shadowRoot
    if (shadow && style.parentNode !== shadow) shadow.append(style)
  }
  const observer = new MutationObserver(apply)
  observer.observe(container, { childList: true })
  apply()

  return () => {
    observer.disconnect()
    style.remove()
  }
}
