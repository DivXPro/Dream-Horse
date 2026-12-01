export const windowControlsChannels = {
  close: 'desktop-window-controls:close',
  minimize: 'desktop-window-controls:minimize',
  toggleFullScreen: 'desktop-window-controls:toggle-full-screen',
  zoom: 'desktop-window-controls:zoom',
  tile: 'desktop-window-controls:tile',
  moveToDisplay: 'desktop-window-controls:move-to-display',
  getState: 'desktop-window-controls:get-state',
  stateChanged: 'desktop-window-controls:state-changed',
} as const

export type WindowTileMode =
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'topLeft'
  | 'topRight'
  | 'bottomLeft'
  | 'bottomRight'
  | 'fill'

type WindowDisplay = {
  id: number
  label: string
  index: number
  current: boolean
}

export type WindowControlState = {
  focused: boolean
  fullScreen: boolean
  displays: WindowDisplay[]
}

export type WindowControls = {
  close(): Promise<void>
  minimize(): Promise<void>
  toggleFullScreen(): Promise<void>
  zoom(): Promise<void>
  tile(mode: WindowTileMode): Promise<void>
  moveToDisplay(displayId: number): Promise<void>
  getState(): Promise<WindowControlState>
  onState(listener: (state: WindowControlState) => void): () => void
}
