import {
  CameraAgentError,
  cameraAgentErrorCodes,
  cameraAgentInputs,
  cameraProductionDestinationSchema,
  parseCameraAgentCommand,
  type CameraAgentCommand,
  type CameraAgentErrorCode,
  type CameraAgentResult,
  type CameraProductionDestination,
  type CameraProductionReceipt,
  type CameraPreviewView,
} from '@dreamloom/script-core/camera-agent'

export type SceneAddress = { dramaId: string; projectId: string }
export type CameraSceneSnapshot = {
  initialState: unknown
  name: string
  revision: number
  coverVersion?: string
  coverLocked?: boolean
}
export type CameraSave = { projectId: string; state: unknown }
export type CameraExport = {
  projectId: string
  kind: 'image' | 'video'
  fileName: string
  mimeType: string
  data: ArrayBuffer
}

type ExportSize = { width: number; height: number }
type VideoOptions = { output?: ExportSize; range?: { startMs: number; endMs: number }; fps?: number }

export type CameraCommand =
  | { type: 'close' | 'dispose' }
  | { type: 'setLocale'; locale: 'zh-CN' | 'en' | 'ja' | 'ru' }
  | { type: 'captureStill'; args?: { output?: ExportSize } }
  | { type: 'startVideo'; args?: VideoOptions }

export type CameraAgentRequest = {
  id: number
  dramaId: string
  sceneId: string
  turnId?: string
  view?: CameraAgentViewState
  command: CameraAgentCommand
}

export type CameraAgentViewState = {
  timeSeconds: number
  cameraId?: `camera:${string}`
  previewView?: CameraPreviewView
}

export type CameraExportReceipt = { status: 'canceled' } | { status: 'saved'; fileName?: string; production?: CameraProductionReceipt }
export type ProductionStageNavigation = CameraProductionDestination & { dramaId: string }
export type StageNavigation = Pick<ProductionStageNavigation, 'dramaId' | 'sceneId'>
export type FormaModelOutput = { glb: ArrayBuffer; vertexCount: number } | { error: string }

export type CameraIpc = {
  loadScene(address: SceneAddress): Promise<CameraSceneSnapshot>
  loadBackgroundScene(): Promise<SceneAddress & CameraSceneSnapshot>
  confirmBackgroundSave(requestId: number): Promise<void>
  editorMounted(input: { projectId: string; revision: number }): Promise<void>
  prepareSceneClose(input: { projectId: string }): Promise<void>
  cancelSceneClose(input: { projectId: string }): Promise<void>
  saveScene(scene: CameraSave): Promise<number>
  saveExport(output: CameraExport): Promise<void>
  saveAgentExport(id: number, output: CameraExport): Promise<CameraExportReceipt>
  generateFormaModel(id: number): Promise<FormaModelOutput>
  onAgentCommand(handler: (request: CameraAgentRequest) => Promise<CameraAgentResult>): () => void
  onAgentCancel(handler: (id: number) => void): () => void
  onAgentTurnEnded(handler: (turnId: string) => void): () => void
  onOpenProductionStage(handler: (target: ProductionStageNavigation) => void): () => void
  onOpenStage(handler: (target: StageNavigation) => void): () => void
  sceneReady(input: { projectId: string; destination: CameraProductionDestination }): Promise<void>
  sceneClosed(scene: { projectId: string }): Promise<void>
  onCommand(handler: (command: CameraCommand, requestId: number) => Promise<void>): () => void
}

export const cameraChannels = {
  loadScene: 'camera-studio:load-scene',
  loadBackgroundScene: 'camera-studio:load-background-scene',
  confirmBackgroundSave: 'camera-studio:confirm-background-save',
  editorMounted: 'camera-studio:editor-mounted',
  prepareSceneClose: 'camera-studio:prepare-scene-close',
  cancelSceneClose: 'camera-studio:cancel-scene-close',
  saveScene: 'camera-studio:save-scene',
  saveExport: 'camera-studio:save-export',
  sceneClosed: 'camera-studio:scene-closed',
  command: 'camera-studio:command',
  commandResult: 'camera-studio:command-result',
  agentCommand: 'camera-studio:agent-command',
  agentResult: 'camera-studio:agent-result',
  agentCancel: 'camera-studio:agent-cancel',
  agentTurnEnded: 'camera-studio:agent-turn-ended',
  saveAgentExport: 'camera-studio:save-agent-export',
  generateFormaModel: 'camera-studio:generate-forma-model',
  openProductionStage: 'camera-studio:open-production-stage',
  openStage: 'camera-studio:open-stage',
  sceneReady: 'camera-studio:scene-ready',
} as const

export const backgroundStageParameter = 'stage-background-editor'

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
}

function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!isPlainRecord(value) || Object.keys(value).some((key) => !keys.includes(key))) {
    throw new Error('Invalid Camera Studio IPC arguments')
  }
  return value as Record<string, unknown>
}

const idPattern = /^[\w-]{1,128}$/

export function parseProductionStageNavigation(value: unknown): ProductionStageNavigation {
  const { dramaId, ...target } = record(value, ['dramaId', 'sceneId', 'rollId', 'episodeId', 'scriptSceneId'])
  if (typeof dramaId !== 'string' || !idPattern.test(dramaId)) throw new Error('Invalid drama ID')
  return { dramaId, ...cameraProductionDestinationSchema.parse(target) }
}

export function parseStageNavigation(value: unknown): StageNavigation {
  const { dramaId, ...target } = record(value, ['dramaId', 'sceneId'])
  if (typeof dramaId !== 'string' || !idPattern.test(dramaId)) throw new Error('Invalid drama ID')
  return { dramaId, ...cameraAgentInputs.openStage.parse(target) }
}

export function parseProductionStageReady(value: unknown) {
  const { projectId, destination } = record(value, ['projectId', 'destination'])
  return { projectId: parseProjectId(projectId), destination: cameraProductionDestinationSchema.parse(destination) }
}

export function parseCameraAgentRequest(input: unknown): CameraAgentRequest {
  const { id, dramaId, sceneId, turnId, view, command } = record(input, ['id', 'dramaId', 'sceneId', 'turnId', 'view', 'command'])
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 ||
      typeof dramaId !== 'string' || !idPattern.test(dramaId) ||
      typeof sceneId !== 'string' || !idPattern.test(sceneId) ||
      (turnId !== undefined && (typeof turnId !== 'string' || !idPattern.test(turnId)))) {
    throw new CameraAgentError('COMMAND_FAILED')
  }
  const parsed = parseCameraAgentCommand(command)
  if (parsed.type === 'openProductionStage' || parsed.type === 'openStage') throw new CameraAgentError('COMMAND_FAILED')
  if (parsed.sceneId !== undefined && parsed.sceneId !== sceneId) {
    throw new CameraAgentError('SCENE_MISMATCH')
  }
  const request: CameraAgentRequest = { id, dramaId, sceneId, ...(typeof turnId === 'string' && { turnId }), command: parsed }
  if (view !== undefined) {
    const { timeSeconds, cameraId, previewView } = record(view, ['timeSeconds', 'cameraId', 'previewView'])
    if (typeof timeSeconds !== 'number' || !Number.isFinite(timeSeconds) ||
      timeSeconds < 0 || timeSeconds > Number.MAX_SAFE_INTEGER / 1000) throw new CameraAgentError('COMMAND_FAILED')
    request.view = {
      timeSeconds,
      ...(cameraId !== undefined && { cameraId: cameraAgentInputs.activateCamera.parse({ sceneId, objectId: cameraId }).objectId }),
      ...(previewView !== undefined && { previewView: cameraAgentInputs.previewFrames.parse({ sceneId, view: previewView }).view! }),
    }
  }
  return request
}

export function parseCameraEditorMounted(input: unknown) {
  const { projectId, revision } = record(input, ['projectId', 'revision'])
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new Error('Invalid Camera Studio editor revision')
  }
  return { projectId: parseProjectId(projectId), revision }
}

export function cameraAgentFailureCode(value: unknown): CameraAgentErrorCode {
  const code = value instanceof Error ? value.message : value
  return cameraAgentErrorCodes.find((known) => known === code) ?? 'COMMAND_FAILED'
}

export function parseProjectId(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('stage:') || !idPattern.test(value.slice(6))) {
    throw new Error('Invalid Camera Studio project ID')
  }
  return value
}

export function parseSceneAddress(input: unknown): SceneAddress {
  const { dramaId, projectId } = record(input, ['dramaId', 'projectId'])
  if (typeof dramaId !== 'string' || !idPattern.test(dramaId)) throw new Error('Invalid drama ID')
  return { dramaId, projectId: parseProjectId(projectId) }
}

export function parseCameraSave(input: unknown): CameraSave {
  const { projectId, state } = record(input, ['projectId', 'state'])
  if (!isPlainRecord(state) || !isPlainRecord(state.sheetsById) ||
      typeof state.definitionVersion !== 'string' || !Array.isArray(state.revisionHistory) ||
      state.revisionHistory.some((revision: unknown) => typeof revision !== 'string')) {
    throw new Error('Invalid Camera Studio snapshot')
  }
  return { projectId: parseProjectId(projectId), state }
}

export function parseSceneClosed(input: unknown): { projectId: string } {
  return { projectId: parseProjectId(record(input, ['projectId']).projectId) }
}

export function parseCameraExport(input: unknown): CameraExport & { extension: string } {
  const { projectId, kind, fileName, mimeType, data } = record(
    input, ['projectId', 'kind', 'fileName', 'mimeType', 'data'],
  )
  const mime = typeof mimeType === 'string' ? mimeType.split(';', 1)[0] : undefined
  const extension = kind === 'image' && mime === 'image/png' ? 'png'
    : kind === 'video' && mime === 'video/mp4' ? 'mp4'
    : kind === 'video' && mime === 'video/webm' ? 'webm'
    : undefined
  if ((kind !== 'image' && kind !== 'video') || !extension || typeof mimeType !== 'string' ||
      typeof fileName !== 'string' || !fileName || fileName.length > 255 ||
      /[\\/\u0000-\u001f]/.test(fileName) || fileName === '.' || fileName === '..' ||
      !(data instanceof ArrayBuffer) || !data.byteLength) {
    throw new Error('Invalid Camera Studio export')
  }
  return { projectId: parseProjectId(projectId), kind, fileName, mimeType, data, extension }
}

function boundedNumber(value: unknown, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max ||
      (integer && !Number.isInteger(value))) {
    throw new Error('Invalid Camera Studio export number')
  }
  return value
}

function parseOutput(value: unknown): ExportSize | undefined {
  if (value === undefined) return
  const { width, height } = record(value, ['width', 'height'])
  return { width: boundedNumber(width, 1, 16_384, true), height: boundedNumber(height, 1, 16_384, true) }
}

export function parseCameraCommand(value: unknown): CameraCommand {
  const { type } = record(value, ['type', 'locale', 'args'])
  switch (type) {
    case 'close':
    case 'dispose':
      record(value, ['type'])
      return { type }
    case 'setLocale': {
      const { locale } = record(value, ['type', 'locale'])
      if (locale !== 'zh-CN' && locale !== 'en' && locale !== 'ja' && locale !== 'ru') {
        throw new Error('Invalid Camera Studio locale')
      }
      return { type, locale }
    }
    case 'captureStill': {
      const { args } = record(value, ['type', 'args'])
      if (args === undefined) return { type }
      const output = parseOutput(record(args, ['output']).output)
      return { type, args: output ? { output } : {} }
    }
    case 'startVideo': {
      const { args } = record(value, ['type', 'args'])
      if (args === undefined) return { type }
      const { output, fps, range } = record(args, ['output', 'fps', 'range'])
      const size = parseOutput(output)
      const options: VideoOptions = size ? { output: size } : {}
      if (fps !== undefined) options.fps = boundedNumber(fps, 1, 60, true)
      if (range !== undefined) {
        const { startMs, endMs } = record(range, ['startMs', 'endMs'])
        const start = boundedNumber(startMs, 0, Number.MAX_SAFE_INTEGER)
        const end = boundedNumber(endMs, 0, Number.MAX_SAFE_INTEGER)
        if (end <= start) throw new Error('Invalid Camera Studio video range')
        options.range = { startMs: start, endMs: end }
      }
      return { type, args: options }
    }
    default:
      throw new Error('Unknown Camera Studio command')
  }
}
