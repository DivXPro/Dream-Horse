import type { InteractionMountContext, InteractionRendererHandle } from '@dreamloom/wrangler/web'

export type { FilmInteractionIntent, FilmInteractionResult } from '@dreamloom/wrangler'
export type {
  InteractionActionView,
  InteractionFrame,
  InteractionMountContext,
  InteractionOptionView,
  InteractionRect,
  InteractionRenderer,
  InteractionRendererHandle,
  InteractionViewport,
} from '@dreamloom/wrangler/web'

export { resizeCanvas } from './canvas.js'
export { getVideoRects, videoPointToStage } from './geometry.js'

export type GsapTimeline = {
  to(target: object, vars: Record<string, unknown>, position?: number | string): GsapTimeline
  totalTime(seconds: number, suppressEvents?: boolean): GsapTimeline
  kill(): void
}

export type PluginRuntimeMap = {
  gsap: {
    timeline(options: { paused: true; repeat?: number; yoyo?: boolean }): GsapTimeline
  }
}

export type PluginRuntimeId = keyof PluginRuntimeMap

export type PluginMountContext<Config> = InteractionMountContext<Config> & {
  runtimes: Readonly<Partial<PluginRuntimeMap>>
}

export type WranglerInteractionPlugin<Config> = {
  apiVersion: 1
  parseConfig(input: unknown): Config
  renderer: {
    mount(context: PluginMountContext<Config>): InteractionRendererHandle
  }
}

export type WranglerRendererPlugin = {
  apiVersion: 1
  parseConfig(input: unknown): unknown
  renderer: {
    mount(context: PluginMountContext<never>): InteractionRendererHandle
  }
}
