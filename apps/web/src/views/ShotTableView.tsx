import { useEffect, useMemo, useState } from 'react'
import { CaretDown as ChevronDown, CaretRight as ChevronRight, ImageBroken as ImageOff } from '@phosphor-icons/react'
import { resolveInlineMentionText } from '@dreamloom/script-core'
import type { DramaPrimaryLanguage, EntityDictionary, EpisodeId, SceneId, ShotId, Shot } from '@dreamloom/script-core'
import type { SceneProjection } from '@dreamloom/script-core'
import { useScriptProjection, timeOfDayLabel, useScriptLanguage } from '@dreamloom/script-react'
import { IconSwap } from '@/components/ui/icon-swap'
import { useTranslation } from '@/i18n/index.js'
import { shotSettingLabel } from '../components/shot-settings-labels.js'
import { useAppRuntime } from '../runtime.js'
import { storyboardScenes } from './storyboard-scenes.js'

const pad = (value: number) => String(value).padStart(2, '0')
const shotNumber = (sceneOrder: number, index: number) =>
  `${pad(sceneOrder + 1)}-${pad(index + 1)}`

const formatDuration = (ms: number | undefined) =>
  ms === undefined ? '-' : `${Math.round(ms / 1000)}s`

/**
 * The shot table: a read-only, per-scene grouped table of every shot in the
 * episode. Clicking a row asks the parent to locate the shot on the canvas.
 */
export function ShotTableView({
  episodeId,
  sceneTitles,
  onLocateShot,
}: {
  episodeId: EpisodeId
  sceneTitles?: ReadonlyMap<SceneId, string> | undefined
  onLocateShot(sceneId: SceneId, shotId: ShotId): void
}) {
  const { session, entityStore, assetStore } = useAppRuntime()
  const { t } = useTranslation()
  const projection = useScriptProjection(session, entityStore, episodeId)

  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((v) => v + 1)), [session])

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const groups = useMemo(
    () =>
      storyboardScenes(projection.scenes, sceneTitles?.keys()).map((scene) => ({
        scene,
        shots: session.getShotsByScene(scene.sceneId),
      })),
    // version invalidates CRDT-derived lists.
    [projection, sceneTitles, session, version],
  )

  if (groups.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-4" data-testid="shot-table">
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          {t('storyboard.empty.noScenes')}
        </p>
      </div>
    )
  }

  return (
    <div className="h-full overflow-auto p-4" data-testid="shot-table">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            <th className="px-2 py-2 font-medium">{t('storyboard.table.headers.image')}</th>
            <th className="px-2 py-2 font-medium">{t('storyboard.table.headers.number')}</th>
            <th className="px-2 py-2 font-medium">{t('storyboard.table.headers.framing')}</th>
            <th className="px-2 py-2 font-medium">{t('storyboard.table.headers.angle')}</th>
            <th className="px-2 py-2 font-medium">{t('storyboard.table.headers.movement')}</th>
            <th className="px-2 py-2 font-medium">{t('storyboard.table.headers.lens')}</th>
            <th className="px-2 py-2 font-medium">{t('storyboard.table.headers.duration')}</th>
            <th className="px-2 py-2 font-medium">{t('storyboard.table.headers.description')}</th>
          </tr>
        </thead>
        <tbody>
          {groups.map(({ scene, shots }) => (
            <FragmentGroup
              key={scene.sceneId}
              scene={scene}
              sceneTitle={sceneTitles?.get(scene.sceneId)}
              shots={shots}
              primaryLanguage={session.primaryLanguage}
              collapsed={collapsed[scene.sceneId] === true}
              onToggle={() =>
                setCollapsed((prev) => ({ ...prev, [scene.sceneId]: !prev[scene.sceneId] }))
              }
              dictionary={entityStore}
              imageUrlOf={(assetId) => assetStore.url(assetId)}
              onLocateShot={onLocateShot}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function FragmentGroup({
  scene,
  sceneTitle,
  shots,
  primaryLanguage,
  collapsed,
  onToggle,
  dictionary,
  imageUrlOf,
  onLocateShot,
}: {
  scene: SceneProjection
  sceneTitle: string | undefined
  shots: Shot[]
  primaryLanguage: DramaPrimaryLanguage | undefined
  collapsed: boolean
  onToggle(): void
  dictionary: EntityDictionary
  imageUrlOf(assetId: string): string
  onLocateShot(sceneId: SceneId, shotId: ShotId): void
}) {
  const { t } = useTranslation()
  useScriptLanguage()
  const intExtLabel =
    scene.intExt === 'EXT'
      ? t('storyboard.intExt.ext', { lng: primaryLanguage })
      : scene.intExt === 'INT_EXT'
        ? t('storyboard.intExt.intExt', { lng: primaryLanguage })
        : scene.intExt === 'EXT_INT'
          ? t('storyboard.intExt.extInt', { lng: primaryLanguage })
          : t('storyboard.intExt.int', { lng: primaryLanguage })
  const intExtMarker = intExtLabel.endsWith('.') ? intExtLabel : `${intExtLabel}.`
  return (
    <>
      <tr className="border-b border-border bg-muted/40">
        <td colSpan={8} className="px-2 py-1.5">
          <button
            type="button"
            data-testid={`shot-group-${scene.sceneId}`}
            className="flex items-center gap-1 text-xs font-semibold"
            onClick={onToggle}
          >
            <IconSwap
              state={collapsed ? 'a' : 'b'}
              iconA={<ChevronRight className="size-3.5" />}
              iconB={<ChevronDown className="size-3.5" />}
            />
            {pad(scene.order + 1)} - {sceneTitle && `${sceneTitle} · `}{intExtMarker}{scene.setName ?? ''}{' '}
            {timeOfDayLabel(scene.timeOfDay, primaryLanguage)} ({shots.length})
          </button>
        </td>
      </tr>
      {!collapsed &&
        shots.map((shot, index) => (
          <tr
            key={shot.id}
            data-testid={`shot-row-${shot.id}`}
            className="cursor-pointer border-b border-border hover:bg-muted/30"
            onClick={() => onLocateShot(scene.sceneId, shot.id)}
          >
            <td className="px-2 py-2">
              {shot.assetId ? (
                <img
                  src={imageUrlOf(shot.assetId)}
                  alt={shotNumber(scene.order, index)}
                  className="h-12 w-20 rounded object-cover"
                />
              ) : (
                <span className="flex h-12 w-20 items-center justify-center rounded bg-muted text-muted-foreground">
                  <ImageOff className="size-4" />
                </span>
              )}
            </td>
            <td className="px-2 py-2 font-medium">{shotNumber(scene.order, index)}</td>
            <td className="px-2 py-2">{shot.framing ? shotSettingLabel('framing', shot.framing, t) : '-'}</td>
            <td className="px-2 py-2">{shot.angle ? shotSettingLabel('angle', shot.angle, t) : '-'}</td>
            <td className="px-2 py-2">{shot.movement ? shotSettingLabel('movement', shot.movement, t) : '-'}</td>
            <td className="px-2 py-2">{shot.lens ? shotSettingLabel('lens', shot.lens, t) : '-'}</td>
            <td className="px-2 py-2">{formatDuration(shot.durationMs)}</td>
            <td className="max-w-64 truncate px-2 py-2">
              {resolveInlineMentionText(shot.description, shot.mentions, dictionary)}
            </td>
          </tr>
        ))}
    </>
  )
}
