import { connectSharedWorkbench, type SharedWorkbench, type WorkbenchHandle, type WritableLibrarySource } from '@dreamerbird/workbench'
import {
  createRemoteStageSession,
  createRemoteStageTransport,
  type SharedClient,
} from '@dreamloom/stage-runtime'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { stageFetch } from './api.js'
import { registerCoverRevision } from './sharedCover.js'
import { watchStageScene, type StageSceneSession } from './sceneSync.js'

type Binding = { sessionId: string; incarnation: string; revision: number; hostRevision: number }

function bind(sceneUrl: string, resume?: string) {
  return stageFetch<Binding>(fetch, `${sceneUrl}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resume }),
    signal: AbortSignal.timeout(10_000),
  })
}

export async function joinStageProtocol(sceneUrl: string): Promise<SharedClient> {
  const binding = await bind(sceneUrl)
  // Authentication comes from the host's normal principal. The server issues
  // the scene client ID and verifies its owner on every request.
  const transport = createRemoteStageTransport({
    url: `${sceneUrl}/protocol`, sessionId: binding.sessionId, token: '',
  })
  let resuming: Promise<Binding> | undefined
  const { client } = createRemoteStageSession({
    transport: {
      async send(request, signal) {
        const result = await transport.send(request, signal)
        // After a server restart the actor's receipts can still be recovered.
        // Never replay a write or change actor in response to an access error.
        if (result.ok || result.code !== 'DENIED' || signal?.aborted || client.isClosed() ||
          !['presence', 'snapshot', 'receipt'].includes(request.kind)) return result
        resuming ??= bind(sceneUrl, binding.sessionId).finally(() => { resuming = undefined })
        const resumed = await resuming.catch(() => undefined)
        if (!resumed || resumed.incarnation !== binding.incarnation || resumed.sessionId !== binding.sessionId ||
          signal?.aborted || client.isClosed()) return result
        return transport.send(request, signal)
      },
      subscribe() {
        // Host ETags include mode changes and are not SDK authority revisions.
        // Presence inspection obtains the actual revision and pulls its delta.
        const inspect = () => { void client.inspectFresh() }
        return watchStageScene(sceneUrl, inspect, inspect)
      },
    },
  })
  try {
    const result = await client.join()
    if (!result.ok) throw new Error(result.message)
    if (client.view().snapshot?.incarnation !== binding.incarnation) throw new Error('Scene session changed')
    registerCoverRevision(client, binding.hostRevision, binding.revision)
    return client
  } catch (error) {
    void client.close()
    throw error
  }
}

export function useStageProtocol(sceneUrl: string, session: StageSceneSession) {
  const [joined, setJoined] = useState<{ session: StageSceneSession; client?: SharedClient; error?: Error }>()
  useEffect(() => {
    if (session.protocol !== 4) return
    let disposed = false
    let active: SharedClient | undefined
    void joinStageProtocol(sceneUrl).then((client) => {
      if (disposed) return void client.close()
      active = client
      setJoined({ session, client })
    }, (error: Error) => {
      if (!disposed) setJoined({ session, error })
    })
    return () => {
      disposed = true
      void active?.close()
    }
  }, [sceneUrl, session])
  const current = joined?.session === session ? joined : undefined
  const client = current?.client
  return { client, initialState: client?.view().snapshot?.state, error: current?.error }
}

function stageTextures(storage: WritableLibrarySource) {
  // The host catalog indexes the raw blob digest, including migrated textures.
  const blobId = /^[a-f0-9]{64}$/
  return {
    async upload(file: File) {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Invalid texture type')
      const image = await createImageBitmap(file)
      image.close()
      const id = await storage.putBlob(file)
      if (!blobId.test(id)) throw new Error('Invalid texture ID')
      return id
    },
    async read(id: string) {
      if (!blobId.test(id)) throw new Error('Invalid texture ID')
      const response = await fetch(await storage.getBlobUrl(id))
      if (!response.ok) throw new Error('Texture unavailable')
      return response.blob()
    },
  }
}

export function useStageConnection(
  studio: WorkbenchHandle,
  client: SharedClient | undefined,
  storage?: WritableLibrarySource,
): SharedWorkbench | undefined {
  // useWorkbench returns a new handle on each render. Only readiness and the
  // joined client own the binding, otherwise a status change would close it.
  const handle = useRef(studio)
  handle.current = studio
  const [connection, setConnection] = useState<SharedWorkbench>()
  const [error, setError] = useState<Error>()
  useLayoutEffect(() => {
    if (!studio.ready || !client) return
    let disposed = false
    let active: SharedWorkbench | undefined
    const close = () => { void (active ?? client).close() }
    const onPageHide = (event: PageTransitionEvent) => { if (!event.persisted) close() }
    window.addEventListener('pagehide', onPageHide)
    void connectSharedWorkbench(handle.current, client, storage && stageTextures(storage)).then((editor) => {
      if (disposed) return void editor.close()
      active = editor
      setConnection(editor)
    }, (cause: Error) => {
      close()
      if (!disposed) setError(cause)
    })
    return () => {
      disposed = true
      window.removeEventListener('pagehide', onPageHide)
      close()
    }
  }, [studio.ready, client, storage])
  if (error) throw error
  return studio.ready && connection?.client === client ? connection : undefined
}
