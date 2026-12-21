import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from '@/i18n'
import { appConfig } from '../config.js'
import { stageSceneUrl } from './api.js'

type CoverImageProps = {
  dramaId: string
  sceneId: string
  // Canvas nodes only store scene IDs, so they request the latest cover directly.
  version?: string | null
  className?: string
  scout?: { url: string; name: string } | undefined
  children: ReactNode
}

export function StageCoverImage({ dramaId, sceneId, version, className, scout, children }: CoverImageProps) {
  const { t } = useTranslation()
  const [failedScout, setFailedScout] = useState<string>()
  const [updated, setUpdated] = useState<string>()
  const [failed, setFailed] = useState<string>()
  useEffect(() => {
    function refresh(event: Event) {
      const change = (event as CustomEvent).detail
      if (change.dramaId === dramaId && change.sceneId === sceneId) setUpdated(change.version)
    }
    window.addEventListener('stage-cover-saved', refresh)
    return () => window.removeEventListener('stage-cover-saved', refresh)
  }, [dramaId, sceneId])

  const current = updated ?? version
  const baseUrl = appConfig.apiBase.replace(/\/api\/?$/, '')
  const url = stageSceneUrl({ baseUrl, dramaId }, sceneId) + '/cover' + (current ? '?v=' + encodeURIComponent(current) : '')
  if (current !== null && failed !== url) {
    return <img src={url} alt="" loading="lazy" className={className} onError={() => setFailed(url)} />
  }
  if (scout && scout.url !== failedScout) {
    const label = `${scout.name} · ${t('entity.cardGrid.mainImage.scout')}`
    return <img src={scout.url} alt={label} title={label} loading="lazy" className={className} onError={() => setFailedScout(scout.url)} />
  }
  return children
}
