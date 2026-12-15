import { WorkbenchViewport, resetWorkbench, useWorkbench } from '@dreamerbird/workbench'
import type { WorkbenchConfig, WorkbenchHandle } from '@dreamerbird/workbench'
import { useEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { useStageObjectNames } from './stageObjectNames.js'

function StageCanvas({ config, onReady, onError, onClose, headerActions }: {
  headerActions?: ReactNode
  config: WorkbenchConfig
  onReady: (studio: WorkbenchHandle) => void
  onError: (error: unknown) => void
  onClose: (() => void) | undefined
}) {
  const studio = useWorkbench(config)
  useStageObjectNames(studio.ready ? studio.sceneProps.project : undefined)
  useEffect(() => {
    if (studio.error) onError(studio.error)
    if (!studio.ready) return
    let active = true
    void studio.api.ready.then(() => { if (active) onReady(studio) }, onError)
    return () => { active = false }
  }, [studio, onReady, onError])
  return studio.ready ? (
    <WorkbenchViewport
      {...studio.sceneProps}
      headerActions={headerActions}
      demoDracoDecoderPath="/draco/"
      {...(onClose && { onCloseScene: onClose })}
    />
  ) : null
}

export function mountStageStudio(container: HTMLElement, config: WorkbenchConfig, onClose?: () => void, headerActions?: ReactNode) {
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
  }
  root.render(<StageCanvas config={config} onReady={resolveReady} onError={rejectReady} onClose={onClose} headerActions={headerActions} />)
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
    unmount,
  }
}
