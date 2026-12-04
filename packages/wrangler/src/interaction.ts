import type { FilmChallengeSnapshot, FilmInteractionIntent, FilmInteractionResult } from './runtime.js'

export type MediaResolver = (
  ref: string,
  context: { signal: AbortSignal },
) => string | Promise<string>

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

export type InteractionFollowUpView = {
  prompt?: string | undefined
  options: readonly { id: string; label: string }[]
}

export type InteractionChallengeView = FilmChallengeSnapshot

export type InteractionFrame = {
  options: readonly InteractionOptionView[]
  actions: readonly InteractionActionView[]
  followUp?: InteractionFollowUpView
  challenge?: InteractionChallengeView
  mediaTimeMs: number
  paused: boolean
  viewport: InteractionViewport
  reducedMotion: boolean
}

export type InteractionSettlementFrame = InteractionFrame & {
  intent: Extract<FilmInteractionIntent, { type: 'choose' }>
  elapsedMs: number
}

export type InteractionChoiceFrame = InteractionFrame & {
  intent: Extract<FilmInteractionIntent, { type: 'choose' }>
  signal: AbortSignal
  hasFollowUp?: boolean
  playAudio(ref: string): Promise<void>
}

export type InteractionMountContext<Config> = {
  container: HTMLElement
  config: Readonly<Config>
  dispatch(intent: FilmInteractionIntent): FilmInteractionResult
  prepareAudio?(ref: string): void
  resolveMedia?: MediaResolver
}

export type InteractionRendererHandle = {
  supportsFollowUp?: boolean
  update(frame: InteractionFrame): void
  afterChoice?(frame: InteractionChoiceFrame): void | Promise<void>
  settle?(frame: InteractionSettlementFrame): boolean
  dispose(): void
}

export interface InteractionRenderer<Config> {
  mount(context: InteractionMountContext<Config>): InteractionRendererHandle
}
