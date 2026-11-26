import type { CameraStudioTheme } from '@dreamerbird/camera-studio'

// Camera Studio reads this config at boot. CSS variables keep an open editor in sync.
export const stageTheme: CameraStudioTheme = {
  surface: 'var(--card)',
  raisedSurface: 'var(--popover)',
  recessedSurface: 'var(--background)',
  inputBackground: 'var(--secondary)',
  border: 'var(--border)',
  text: 'var(--foreground)',
  secondaryText: 'var(--secondary-foreground)',
  mutedText: 'var(--muted-foreground)',
  accent: 'var(--accent-action, var(--primary))',
  hoverBackground: 'var(--fill-hover)',
  selectedBackground: 'var(--accent-tint, var(--fill-selected))',
  // Studio also uses this color behind the text of draggable number inputs.
  selectedBorder: 'color-mix(in srgb, var(--outline-active) 45%, var(--card))',
}
