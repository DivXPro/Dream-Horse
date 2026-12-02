import type { FilmInteractionIntent, FilmInteractionResult } from './runtime.js'

export type InteractionOptionView = {
  edgeId: string
  label: string
}

export type InteractionActionView = {
  actionId: string
  label: string
}

export type InteractionFrame = {
  options: readonly InteractionOptionView[]
  actions: readonly InteractionActionView[]
  mediaTimeMs: number
  paused: boolean
  viewport: {
    width: number
    height: number
    pixelRatio: number
  }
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
