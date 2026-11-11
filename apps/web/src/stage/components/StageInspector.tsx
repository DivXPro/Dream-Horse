import type { CameraStudioApi, WritableLibrarySource } from '@dreamerbird/camera-studio'
import { useTranslation } from '@/i18n/index.js'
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
  const { t } = useTranslation()
  const selectedId = snapshot.selectedObjectIds[0]
  const selected = snapshot.objects.find((object) => object.id === selectedId)

  return (
    <aside className="min-h-0 overflow-y-auto border-l bg-sidebar backdrop-blur-xl" aria-label={t('stage.inspector.aria')}>
      <div className="border-b px-3 py-2.5">
        <h2 className="text-sm font-medium">{t('stage.inspector.title')}</h2>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{selected?.key ?? t('stage.inspector.noneSelected')}</p>
      </div>
      {snapshot.error ? (
        <p role="alert" className="p-3 text-sm text-destructive">{t('stage.inspector.refreshFailed')}</p>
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
        <p className="p-3 text-sm text-muted-foreground">{t('stage.inspector.selectModelHint')}</p>
      )}
    </aside>
  )
}
