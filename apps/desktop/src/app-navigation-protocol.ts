export const appNavigationChannels = {
  openSettings: 'desktop-navigation:open-settings',
} as const

export type AppNavigation = {
  onOpenSettings(listener: () => void): () => void
}
