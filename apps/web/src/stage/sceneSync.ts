import { HttpPatchAdapter, loadSceneSyncState } from '@dreamerbird/camera-studio/scene-sync'
import type { SceneSyncState } from '@dreamerbird/camera-studio/scene-sync'
import type { StageSceneDocument } from '@dreamloom/script-core'

export type StageSceneSession = {
  scene: StageSceneDocument
  state: SceneSyncState
  revision(): number
  ownsCommit(commitId: string): boolean
}

export async function loadStageSceneSession(sceneUrl: string): Promise<StageSceneSession> {
  let scene: StageSceneDocument | undefined
  let revision = 0
  let lastCommit: string | null = null
  const request: typeof fetch = async (input, init) => {
    if (init?.method) {
      lastCommit = new Headers(init.headers).get('Idempotency-Key')
      const response = await fetch(input, init)
      if (response.ok) {
        const tag = /^"(\d+)"$/.exec(response.headers.get('ETag') ?? '')
        if (tag) revision = Math.max(revision, Number(tag[1]))
      }
      return response
    }
    const response = await fetch(input, init)
    if (!response.ok) return response
    const body = await response.json() as { scene: StageSceneDocument }
    scene = body.scene
    revision = scene.revision
    return Response.json(scene.state, { headers: { ETag: response.headers.get('ETag') ?? '' } })
  }
  const state = await loadSceneSyncState(new HttpPatchAdapter(sceneUrl, request), { throttleMs: 0 })
  if (!scene) throw new Error('Scene not found')
  return { scene, state, revision: () => revision, ownsCommit: (commitId) => commitId === lastCommit }
}

export function watchStageScene(
  sceneUrl: string,
  onRevision: (revision: number, commitId?: string) => void,
): () => void {
  const url = new URL(`${sceneUrl}/events`, location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  let socket: WebSocket
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let delay = 1_000
  let closed = false

  const connect = () => {
    socket = new WebSocket(url)
    socket.addEventListener('open', () => { delay = 1_000 })
    socket.addEventListener('message', (message: MessageEvent<string>) => {
      if (closed) return
      const event = JSON.parse(message.data) as { type: string; revision: number; commitId?: string }
      if (event.type === 'stage.scene.changed' && Number.isSafeInteger(event.revision)) {
        onRevision(event.revision, event.commitId)
      }
    })
    socket.addEventListener('close', () => {
      if (closed) return
      reconnect = setTimeout(connect, delay)
      delay = Math.min(delay * 2, 30_000)
    })
  }
  connect()
  return () => {
    closed = true
    clearTimeout(reconnect)
    socket.close()
  }
}
