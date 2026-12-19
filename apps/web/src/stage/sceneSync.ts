import { HttpPatchAdapter, loadSceneSyncState } from '@dreamerbird/workbench/scene-sync'
import type { SceneSyncState } from '@dreamerbird/workbench/scene-sync'
import type { StageSceneDocument } from '@dreamloom/script-core'
import { stageFetch } from './api.js'

export type StageSceneSession = {
  scene: StageSceneDocument
  protocol?: 3 | 4
  collaboration?: boolean
  canEdit?: boolean
  state: SceneSyncState
  revision(): number
  ownsCommit(commitId: string): boolean
}

export async function loadStageSceneSession(sceneUrl: string): Promise<StageSceneSession> {
  let scene: StageSceneDocument | undefined
  let revision = 0
  let protocol: 3 | 4 = 3
  let collaboration = false
  let canEdit = true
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
    const body = await response.json() as { scene: StageSceneDocument; protocol?: 3 | 4; collaboration?: boolean; canEdit?: boolean }
    protocol = body.protocol === 4 ? 4 : 3
    collaboration = protocol === 4 || body.collaboration === true
    canEdit = body.canEdit !== false
    scene = body.scene
    revision = scene.revision
    return Response.json(scene.state, { headers: { ETag: response.headers.get('ETag') ?? '' } })
  }
  const state = await loadSceneSyncState(new HttpPatchAdapter(sceneUrl, request), { throttleMs: 0 })
  if (!scene) throw new Error('Scene not found')
  return { scene, protocol, collaboration, canEdit, state, revision: () => revision, ownsCommit: (commitId) => commitId === lastCommit }
}

export async function setSceneCollaboration(sceneUrl: string, revision: number, enabled: boolean) {
  await stageFetch(fetch, `${sceneUrl}/collaboration`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'If-Match': `"${revision}"` },
    body: JSON.stringify({ enabled }),
  })
  return loadStageSceneSession(sceneUrl)
}

export function watchStageScene(
  sceneUrl: string,
  onRevision: (revision: number, commitId?: string) => void,
  refresh?: () => void,
): () => void {
  const url = new URL(`${sceneUrl}/events`, location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  let socket: WebSocket
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let delay = 1_000
  let closed = false

  // A mode change can race a previous refresh, or be missed by a live socket.
  // Compare ETags without transferring large scene snapshots on each poll.
  const check = async () => {
    if (closed || document.hidden) return
    if (refresh) return refresh()
    const response = await fetch(sceneUrl, { method: 'HEAD', cache: 'no-store' }).catch(() => null)
    if (closed || !response?.ok) return
    const tag = /^"(\d+)"$/.exec(response.headers.get('ETag') ?? '')
    if (tag) onRevision(Number(tag[1]))
  }
  const poll = refresh ? undefined : setInterval(check, 15_000)
  document.addEventListener('visibilitychange', check)
  window.addEventListener('online', check)

  const connect = () => {
    socket = new WebSocket(url)
    socket.addEventListener('open', () => {
      delay = 1_000
      if (!closed) refresh?.()
    })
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
    clearInterval(poll)
    document.removeEventListener('visibilitychange', check)
    window.removeEventListener('online', check)
    clearTimeout(reconnect)
    socket.close()
  }
}
