import type { CameraStudioApi, WritableLibrarySource } from '@dreamerbird/camera-studio'
import type { CameraStudioSnapshot } from '../useCameraStudioSnapshot.js'
import { MaterialPanel } from './MaterialPanel.js'

export function StageInspector({
  api,
  snapshot,
  storage,
}: {
  api: CameraStudioApi
  snapshot: CameraStudioSnapshot
  storage: WritableLibrarySource
}) {
  const selectedId = snapshot.selectedObjectIds[0]
  const selected = snapshot.objects.find((object) => object.id === selectedId)

  return (
    <aside className="min-h-0 overflow-y-auto border-l bg-sidebar backdrop-blur-xl" aria-label="场景检查器">
      <div className="border-b px-3 py-2.5">
        <h2 className="text-sm font-medium">检查器</h2>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{selected?.key ?? '未选择对象'}</p>
      </div>
      {snapshot.error ? (
        <p role="alert" className="p-3 text-sm text-destructive">场景状态刷新失败</p>
      ) : selected?.kind === 'model' ? (
        <MaterialPanel
          key={selected.id}
          api={api}
          objectId={selected.id}
          storage={storage}
          version={snapshot.version}
          onChanged={snapshot.refresh}
        />
      ) : (
        <p className="p-3 text-sm text-muted-foreground">选择模型以编辑材质与关键帧。</p>
      )}
    </aside>
  )
}
