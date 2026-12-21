import { Cards, Cube, CursorClick, GitBranch, LockKey, TreeStructure } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import type { InteractivePluginRef, InteractiveTemplate } from '@dreamloom/script-core'
import { interactionParameterPointer, type InteractionComponentDefinition } from '@dreamloom/wrangler-player'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n'
import { useInteractionComponents } from './interaction-catalog.js'
import { useInteractionWorkshopLabels } from './interaction-workshop-labels.js'
import { useInteractiveLabels } from './interactive-labels.js'

export type InteractiveComponentPreset = {
  template: InteractiveTemplate
  definition?: InteractionComponentDefinition
}

const templateIcons = {
  choice: GitBranch,
  'choice-with-follow-up': TreeStructure,
  'path-choice': TreeStructure,
  action: CursorClick,
  unlock: LockKey,
  draw: Cards,
} satisfies Record<InteractiveTemplate, typeof Cube>

function useComponentLabels() {
  const labels = useInteractiveLabels()
  const { i18n } = useTranslation()
  const chinese = i18n.resolvedLanguage?.startsWith('zh')
  return {
    builtIn: chinese ? '内置组件' : 'Built-in components',
    workshop: chinese ? '工坊组件' : 'Workshop components',
    defaultRenderer: labels.defaultRenderer,
    yes: labels.yes,
    no: labels.no,
    templates: {
      choice: labels.standardChoice,
      'choice-with-follow-up': labels.followUpTemplate,
      'path-choice': labels.pathChoiceTemplate,
      action: labels.videoAction,
      unlock: labels.unlockTemplate,
      draw: labels.drawTemplate,
    } satisfies Record<InteractiveTemplate, string>,
  }
}

function ComponentThumbnail({ template, url, className }: {
  template: InteractiveTemplate | undefined
  url: string | undefined
  className: string
}) {
  const [failedUrl, setFailedUrl] = useState<string>()
  const Icon = template ? templateIcons[template] : Cube
  return (
    <span aria-hidden="true" className={cn(
      'grid shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground',
      className,
    )}>
      {url && url !== failedUrl ? (
        <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async"
          referrerPolicy="no-referrer" onError={() => setFailedUrl(url)} />
      ) : <Icon className="size-6" weight="duotone" />}
    </span>
  )
}

function ComponentCard({ preset, name, detail, onSelect }: {
  preset: InteractiveComponentPreset
  name: string
  detail?: string
  onSelect: (preset: InteractiveComponentPreset) => void
}) {
  return (
    <Button type="button" variant="outline" aria-label={detail ? `${name} · ${detail}` : name}
      className="h-auto min-w-0 flex-col items-stretch justify-start gap-2 whitespace-normal p-2 text-start"
      onClick={() => onSelect(preset)}>
      <ComponentThumbnail template={preset.template} url={preset.definition?.authoring.thumbnailUrl}
        className="aspect-video w-full" />
      <span className="px-1">
        <span className="block wrap-anywhere">{name}</span>
        {detail && <span className="block text-xs font-normal text-muted-foreground">{detail}</span>}
      </span>
    </Button>
  )
}

const cardGridClass = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))] gap-2'

export function InteractiveComponentPicker({ allowedTemplates, onSelect }: {
  allowedTemplates: readonly InteractiveTemplate[]
  onSelect: (preset: InteractiveComponentPreset) => void
}) {
  const labels = useComponentLabels()
  const workshop = useInteractionWorkshopLabels()
  const { catalog, request, retry } = useInteractionComponents()
  const pending = useRef<AbortController>(undefined)
  const [installState, setInstallState] = useState<'idle' | 'pending' | 'failed'>('idle')
  useEffect(() => () => pending.current?.abort(), [])
  const latest = new Map<string, { template: InteractiveTemplate; definition: InteractionComponentDefinition; detail: string }>()
  if (request.status === 'ready') {
    for (const definition of request.components) {
      const compatible = definition.authoring.templates.filter((template) => allowedTemplates.includes(template)
        && (template !== 'path-choice' || definition.authoring.interactionPaths?.length))
      for (const template of compatible) {
        const key = `${definition.id}/${template}`
        const previous = latest.get(key)
        if (!previous || definition.version.localeCompare(previous.definition.version, 'en', { numeric: true }) > 0) {
          const detail = compatible.length > 1 ? `${definition.version} · ${labels.templates[template]}` : definition.version
          latest.set(key, { template, definition, detail })
        }
      }
    }
  }
  const releases = [...latest.values()]

  function select(preset: InteractiveComponentPreset) {
    pending.current?.abort()
    if (!preset.definition) {
      onSelect(preset)
      return
    }
    const abort = new AbortController()
    pending.current = abort
    setInstallState('pending')
    void catalog.install(preset.definition, abort.signal).then(() => {
      if (abort.signal.aborted) return
      setInstallState('idle')
      onSelect(preset)
    }).catch(() => {
      if (!abort.signal.aborted) setInstallState('failed')
    })
  }

  return (
    <div className="grid min-w-0 gap-4">
      {allowedTemplates.includes('choice') && <section className="grid gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">{labels.builtIn}</h3>
        <div className={cardGridClass}>
          <ComponentCard preset={{ template: 'choice' }} name={labels.templates.choice} onSelect={select} />
        </div>
      </section>}
      <section className="grid min-w-0 gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">{labels.workshop}</h3>
        {installState === 'pending' && <p role="status" className="text-xs text-muted-foreground">{workshop.installing}</p>}
        {installState === 'failed' && <p role="alert" className="text-xs text-destructive">{workshop.installFailed}</p>}
        {request.status === 'loading' && <p role="status" className="text-xs text-muted-foreground">{workshop.loading}</p>}
        {request.status === 'failed' && <div className="flex items-center gap-2">
          <p role="alert" className="text-xs text-destructive">{workshop.catalogFailed}</p>
          <Button type="button" variant="outline" size="xs" onClick={retry}>{workshop.retry}</Button>
        </div>}
        {request.status === 'ready' && (releases.length ? (
          <div className={cardGridClass}>
            {releases.map(({ template, definition, detail }) => (
              <ComponentCard key={`${definition.id}@${definition.version}/${template}`} preset={{ template, definition }}
                name={definition.authoring.name} detail={detail} onSelect={select} />
            ))}
          </div>
        ) : <p className="text-xs text-muted-foreground">{workshop.noMatchingComponent}</p>)}
      </section>
    </div>
  )
}

type ComponentHighlight = { label: string; value: string }

function ComponentPreview({ template, value, definition, highlights = [] }: {
  template: InteractiveTemplate | undefined
  value?: InteractivePluginRef
  definition?: InteractionComponentDefinition | undefined
  highlights?: readonly ComponentHighlight[] | undefined
}) {
  const labels = useComponentLabels()
  const name = definition?.authoring.name ?? value?.id ?? (template ? labels.templates[template] : labels.defaultRenderer)
  const uiSchema = definition?.authoring.uiSchema
  const order = new Map(uiSchema?.order?.map((pointer, index) => [pointer, index]))
  const config = Object.entries(value?.config ?? {}).map(([key, entry]) => ({
    key, entry, pointer: interactionParameterPointer([key]),
  }))
  const valuesByPointer = new Map(config.map(({ pointer, entry }) => [pointer, entry]))
  const setupDetails = config.flatMap(({ key, entry, pointer }) => {
    if (typeof entry !== 'string' && typeof entry !== 'number' && typeof entry !== 'boolean') return []
    const field = uiSchema?.fields?.[pointer]
    if (field?.visibleWhen && valuesByPointer.get(field.visibleWhen.field) !== field.visibleWhen.equals) return []
    return [{
      key,
      label: field?.label ?? key,
      value: typeof entry === 'boolean' ? (entry ? labels.yes : labels.no) : String(entry),
      order: order.get(pointer) ?? order.size,
    }]
  }).sort((left, right) => left.order - right.order)
  const details = [
    ...setupDetails.slice(0, Math.max(1, 3 - highlights.length)),
    ...highlights.map((highlight, index) => ({ key: 'highlight-' + index, ...highlight })),
  ].slice(0, 3)

  return (
    <div className="flex min-w-0 items-start gap-3">
      <ComponentThumbnail template={template} url={definition?.authoring.thumbnailUrl} className="h-14 w-20" />
      <div className="grid min-w-0 gap-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm font-medium wrap-anywhere">{name}</span>
          {value && <span className="text-xs text-muted-foreground">{value.version}</span>}
        </div>
        {details.length > 0 && <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-xs">
          {details.map(({ key, label, value: text }) => (
            <div key={key} className="contents">
              <dt className="truncate text-muted-foreground" title={label}>{label}</dt>
              <dd className="truncate" title={text}>{text}</dd>
            </div>
          ))}
        </dl>}
      </div>
    </div>
  )
}

function PinnedComponentPreview({ template, value, highlights }: {
  template: InteractiveTemplate | undefined
  value: InteractivePluginRef
  highlights?: readonly ComponentHighlight[] | undefined
}) {
  const { request } = useInteractionComponents()
  const definition = request.status === 'ready'
    ? request.components.find(({ id, version }) => id === value.id && version === value.version)
    : undefined
  return <ComponentPreview template={template} value={value} definition={definition} highlights={highlights} />
}

export function InteractiveComponentPreview({ template, value, highlights }: {
  template: InteractiveTemplate | undefined
  value: InteractivePluginRef | undefined
  highlights?: readonly ComponentHighlight[] | undefined
}) {
  return value ? <PinnedComponentPreview template={template} value={value} highlights={highlights} />
    : <ComponentPreview template={template} highlights={highlights} />
}
