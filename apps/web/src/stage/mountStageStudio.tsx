import { WorkbenchViewport, resetWorkbench, useWorkbench } from '@dreamerbird/workbench'
import type { SharedWorkbench, WorkbenchConfig, WorkbenchHandle } from '@dreamerbird/workbench'
import type { SharedClient } from '@dreamloom/stage-runtime'
import { useEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { useStageConnection } from './stageProtocol.js'
import { useStageObjectNames } from './stageObjectNames.js'
import { useSharedAgentCollaborationActivity } from './agentCollaborationActivity.js'

function StageCanvas({ config, onReady, onError, onClose, headerActions, client }: {
  client: SharedClient | undefined
  headerActions?: ReactNode
  config: WorkbenchConfig
  onReady: (studio: WorkbenchHandle, connection?: SharedWorkbench) => void
  onError: (error: unknown) => void
  onClose: (() => void) | undefined
}) {
  const studio = useWorkbench(config)
  const storage = config.storage && 'putBlob' in config.storage ? config.storage : undefined
  const connection = useStageConnection(studio, client, storage)
  const agentActivity = useSharedAgentCollaborationActivity(connection)
  const ready = studio.ready && (!client || !!connection)
  useStageObjectNames(studio.ready && !client ? studio.sceneProps.project : undefined)
  useEffect(() => {
    if (studio.error) onError(studio.error)
    if (!ready) return
    let active = true
    void studio.api.ready.then(() => { if (active) onReady(studio, connection) }, onError)
    return () => { active = false }
  }, [studio, ready, connection, onReady, onError])
  return ready ? (
    <WorkbenchViewport
      {...studio.sceneProps}
      {...(connection && { collaboration: connection, agentActivity })}
      headerActions={headerActions}
      demoDracoDecoderPath="/draco/"
      {...(onClose && { onCloseScene: onClose })}
    />
  ) : null
}

export function mountStageStudio(container: HTMLElement, config: WorkbenchConfig, onClose?: () => void, headerActions?: ReactNode, client?: SharedClient) {
  let connection: SharedWorkbench | undefined
  if (client) {
    const snapshot = client.view().snapshot
    if (!snapshot || client.isClosed()) throw new Error('Join the scene before mounting the editor')
    const { agent: _agent, ...sharedConfig } = config
    config = { ...sharedConfig, sync: false, state: { initialState: snapshot.state } }
  }
  let resolveReady!: (studio: WorkbenchHandle) => void
  let rejectReady!: (error: unknown) => void
  const ready = new Promise<WorkbenchHandle>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  const root = createRoot(container, { onUncaughtError: rejectReady })
  let mounted = true
  const unmount = () => {
    if (!mounted) return
    mounted = false
    root.unmount()
    void client?.close()
    connection = undefined
  }
  root.render(<StageCanvas
    config={config} client={client} onError={rejectReady} onClose={onClose} headerActions={headerActions}
    onReady={(studio, editor) => {
      connection = editor
      resolveReady(studio)
    }}
  />)
  return {
    async open() {
      try {
        return await ready
      } catch (error) {
        unmount()
        await resetWorkbench().catch(() => {})
        throw error
      }
    },
    connection: () => connection,
    unmount,
  }
}
