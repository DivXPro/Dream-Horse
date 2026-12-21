import { useId, type ReactNode } from 'react'
import { Clock, LinkSimple } from '@phosphor-icons/react'
import type { StageSceneSummary } from '@dreamloom/script-core'
import { StageCoverImage } from './StageCoverImage.js'
import { Badge } from '@/components/ui/badge'
import { useTranslation } from '@/i18n'

type SceneCardProps = {
  scene: StageSceneSummary
  binding?: string | undefined
  scout?: { url: string; name: string } | undefined
  onOpen?: () => void
  children: ReactNode
}

export const sceneGridClass = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-5'
export const sceneCardClass = 'min-w-0 overflow-hidden rounded-2xl bg-card text-card-foreground shadow-xs ring-1 ring-foreground/10'

export function StageSceneCard({ scene, binding, scout, onOpen, children }: SceneCardProps) {
  const { t, i18n } = useTranslation()
  const bindingId = useId()
  const date = new Date(scene.updatedAt)
  const locale = i18n.resolvedLanguage ?? i18n.language
  const Details = onOpen ? 'span' : 'div'
  const Title = onOpen ? 'span' : 'h2'

  const content = (
    <>
      <span className="relative block aspect-video overflow-hidden bg-muted">
        <StageCoverImage
          dramaId={scene.dramaId}
          sceneId={scene.id}
          version={scene.coverVersion ?? null}
          scout={scout}
          className="size-full object-cover motion-safe:transition-transform motion-safe:duration-300 group-hover/scene:scale-[1.035]"
        >
          <span className="stage-card-studio absolute inset-0 flex items-center justify-center">
            <img src="/production/studio-scene.svg" alt="" loading="lazy" className="size-[82%] object-contain" />
          </span>
        </StageCoverImage>
        {binding && (
          <Badge
            id={bindingId}
            title={binding}
            className="absolute bottom-3 left-3 h-6 max-w-[calc(100%-1.5rem)] gap-1.5 bg-black/65 px-2.5 text-white backdrop-blur-sm"
          >
            <LinkSimple aria-hidden="true" weight="bold" className="shrink-0" />
            <span className="truncate">{binding}</span>
          </Badge>
        )}
      </span>
      <Details className={onOpen ? 'block py-3.5 pr-14 pl-4' : 'px-4 py-3.5'}>
        <Title title={scene.name} className="block truncate text-base leading-6 font-semibold">{scene.name}</Title>
        <span className="mt-1 flex items-center gap-2 text-xs leading-5 text-muted-foreground">
          {onOpen && (
            <>
              <time dateTime={date.toISOString()} className="flex items-center gap-1.5">
                <Clock aria-hidden="true" className="size-3.5" />
                {date.toLocaleDateString(locale, { dateStyle: 'medium' })}
              </time>
              <span aria-hidden="true" className="size-0.5 rounded-full bg-muted-foreground" />
            </>
          )}
          <span>{t(onOpen ? 'stage.views.drama.revision' : 'stage.views.global.globalSnapshot', { revision: scene.revision })}</span>
        </span>
      </Details>
    </>
  )

  return (
    <article role="listitem" className={`${sceneCardClass} relative flex flex-col transition-shadow hover:shadow-md`}>
      {onOpen ? (
        <>
          <button
            type="button"
            aria-label={t('stage.views.drama.openSceneAria', { name: scene.name })}
            aria-describedby={binding ? bindingId : undefined}
            className="group/scene block w-full cursor-pointer rounded-2xl text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            onClick={onOpen}
          >
            {content}
          </button>
          <div className="absolute right-3 bottom-5">{children}</div>
        </>
      ) : (
        <>
          {content}
          <div className="mt-auto px-4 pb-4">{children}</div>
        </>
      )}
    </article>
  )
}
