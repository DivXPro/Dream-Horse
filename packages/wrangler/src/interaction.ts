import type { FilmInteractionIntent, FilmInteractionResult } from './runtime.js'

export type InteractionOptionView = {
  edgeId: string
  label: string
}

export type InteractionActionView = {
  actionId: string
  label: string
}

export type InteractionRect = {
  x: number
  y: number
  width: number
  height: number
}

export type InteractionViewport = {
  width: number
  height: number
  pixelRatio: number
  videoRect?: InteractionRect | undefined
  visibleVideoRect?: InteractionRect | undefined
}

export type InteractionFrame = {
  options: readonly InteractionOptionView[]
  actions: readonly InteractionActionView[]
  mediaTimeMs: number
  paused: boolean
  viewport: InteractionViewport
  reducedMotion: boolean
}

export type InteractionMountContext<Config> = {
  container: HTMLElement
  config: Readonly<Config>
  dispatch(intent: FilmInteractionIntent): FilmInteractionResult
}

export type InteractionRendererHandle = {
  update(frame: InteractionFrame): void
  dispose(): void
}

export interface InteractionRenderer<Config> {
  mount(context: InteractionMountContext<Config>): InteractionRendererHandle
}
