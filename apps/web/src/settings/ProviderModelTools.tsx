import { useEffect, useRef, useState } from 'react'
import { Combobox } from '@base-ui/react/combobox'
import { ArrowsClockwise, CaretDown } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n/index.js'
import { ModelLogo } from './ModelLogo.js'
import { getAgentProviderModels, getMagpieCatalog, probeCustomProvider } from './api.js'
import type { CustomProviderModel, CustomProviderProbeAction, CustomProviderProbeResult, CustomProviderProtocol } from './api.js'

type ProbeFeedback = { action: CustomProviderProbeAction; result: CustomProviderProbeResult | null }
type ProbeTarget = { protocol: CustomProviderProtocol; savedProviderId: string | null } | { providerId: string }

function modelLabel({ id, name }: CustomProviderModel) {
  return id === name ? id : `${name} (${id})`
}

function ModelPicker({ models, value, onSelect }: {
  models: CustomProviderModel[]
  value: string
  onSelect: (model: string) => void
}) {
  const { t } = useTranslation()
  const selected = models.find(({ id }) => id === value) ?? null

  return (
    <Combobox.Root<CustomProviderModel>
      items={models}
      value={selected}
      itemToStringLabel={modelLabel}
      itemToStringValue={(item) => item.id}
      isItemEqualToValue={(item, selection) => item.id === selection.id}
      onValueChange={(item) => { if (item) onSelect(item.id) }}
    >
      <Combobox.Trigger aria-label={t('settings.customProviderProbe.pick')} render={<Button type="button" size="sm" variant="outline" />}>
        {t('settings.customProviderProbe.pick')}
        <CaretDown aria-hidden="true" />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} align="start" className="z-[70] w-80 max-w-(--available-width)">
          <Combobox.Popup aria-label={t('settings.customProviderProbe.pick')} className="rounded-lg border bg-popover p-1.5 text-popover-foreground shadow-md outline-none">
            <Combobox.Input
              render={<Input />}
              aria-label={t('settings.customProviderProbe.search')}
              placeholder={t('settings.customProviderProbe.search')}
              autoComplete="off"
              spellCheck={false}
            />
            <Combobox.Empty className="px-1.5 py-2 text-xs text-muted-foreground empty:hidden">
              {t('settings.customProviderProbe.noMatches')}
            </Combobox.Empty>
            <Combobox.List className="mt-1 max-h-52 overflow-y-auto overscroll-contain empty:hidden">
              {(item: CustomProviderModel) => (
                <Combobox.Item
                  key={item.id}
                  value={item}
                  className="flex cursor-default items-center gap-2 rounded-md px-1.5 py-1.5 text-sm [overflow-wrap:anywhere] data-highlighted:bg-muted data-selected:font-medium"
                >
                  <ModelLogo model={item.id} label={item.name} moduleKey="agentLlm" />
                  <span className="min-w-0">{modelLabel(item)}</span>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}

export function ProviderModelTools({ target, baseUrl, apiKey, canProbe, value, onSelect }: {
  target: ProbeTarget
  baseUrl: string
  apiKey: string | null
  canProbe: boolean
  value: string
  onSelect: (model: string) => void
}) {
  const { t } = useTranslation()
  const url = baseUrl.trim()
  const key = apiKey?.trim()
  const model = value.trim()
  const protocol = 'protocol' in target ? target.protocol : undefined
  const providerId = 'providerId' in target ? target.providerId : target.savedProviderId
  const [feedback, setFeedback] = useState<ProbeFeedback | null>(null)
  const [models, setModels] = useState<CustomProviderModel[]>([])
  const active = useRef<{ action: CustomProviderProbeAction; controller: AbortController } | null>(null)

  useEffect(() => {
    setModels([])
    setFeedback(null)
    return () => {
      active.current?.controller.abort()
      active.current = null
    }
  }, [canProbe, key, protocol, providerId, url])

  useEffect(() => {
    if (active.current?.action === 'test') {
      active.current.controller.abort()
      active.current = null
    }
    setFeedback((previous) => previous?.action === 'test' ? null : previous)
  }, [model])

  async function run(action: CustomProviderProbeAction) {
    if (!canProbe || active.current) return
    const controller = new AbortController()
    active.current = { action, controller }
    setFeedback({ action, result: null })
    try {
      const input = { baseUrl: url, ...(key ? { apiKey: key } : {}) }
      const result = 'protocol' in target
        ? await probeCustomProvider({
          ...input,
          action,
          protocol: target.protocol,
          ...(!key && target.savedProviderId ? { providerId: target.savedProviderId } : {}),
          ...(action === 'test' && model ? { model } : {}),
        }, controller.signal)
        : await getAgentProviderModels(target.providerId, input, controller.signal)
      if (controller.signal.aborted) return
      if (result.models) setModels(result.models)
      setFeedback({ action, result })
    } catch {
      if (!controller.signal.aborted) setFeedback({ action, result: { status: 'error' } })
    } finally {
      if (active.current?.controller === controller) active.current = null
    }
  }

  const loading = feedback?.result === null
  let message = ''
  if (feedback) {
    const { action, result } = feedback
    if (!result) message = t(action === 'test' ? 'settings.customProviderProbe.testing' : 'settings.customProviderProbe.fetching')
    else if (result.status !== 'ready') message = t(`settings.customProviderProbe.${result.status}`)
    else if (action === 'test' && (result.model || model)) message = t('settings.customProviderProbe.testReady', { model: result.model || model })
    else if (result.models?.length) message = t('settings.customProviderProbe.modelsReady', { count: result.models.length })
    else message = t('settings.customProviderProbe.empty')
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {protocol && (
          <Button type="button" size="sm" variant="outline" disabled={!canProbe || loading} onClick={() => void run('test')}>
            {t('settings.customProviderProbe.test')}
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" disabled={!canProbe || loading} onClick={() => void run('models')}>
          {t('settings.customProviderProbe.fetch')}
        </Button>
        {models.length > 0 && <ModelPicker models={models} value={model} onSelect={onSelect} />}
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground empty:m-0" role="status">{message}</p>
    </div>
  )
}

export function ModelCatalogRefresh({
  providerId,
  protocol,
  baseUrl,
  apiKey,
  disabled = false,
  onLoaded,
}: {
  providerId: string
  protocol: CustomProviderProtocol | undefined
  baseUrl: string
  apiKey: string | null
  disabled?: boolean
  onLoaded: (models: CustomProviderModel[]) => void
}) {
  const { t } = useTranslation()
  const [feedback, setFeedback] = useState<CustomProviderProbeResult | null | undefined>(undefined)
  const active = useRef<AbortController | null>(null)

  useEffect(() => () => {
    active.current?.abort()
    active.current = null
  }, [])

  async function refresh() {
    if (disabled || active.current) return
    const controller = new AbortController()
    active.current = controller
    setFeedback(null)
    try {
      const result = providerId === 'magpie'
        ? await getMagpieCatalog(controller.signal)
        : protocol
          ? await probeCustomProvider({
            action: 'models',
            protocol,
            baseUrl,
            ...(apiKey ? { apiKey } : {}),
            providerId,
          }, controller.signal)
          : await getAgentProviderModels(providerId, {
            baseUrl,
            ...(apiKey ? { apiKey } : {}),
          }, controller.signal)
      if (controller.signal.aborted) return
      if (result.status === 'ready') onLoaded(result.models ?? [])
      setFeedback(result)
    } catch {
      if (!controller.signal.aborted) setFeedback({ status: 'error' })
    } finally {
      if (active.current === controller) active.current = null
    }
  }

  const loading = feedback === null
  const message = feedback === undefined
    ? ''
    : feedback === null
      ? t('settings.customProviderProbe.fetching')
      : feedback.status !== 'ready'
        ? t(`settings.customProviderProbe.${feedback.status}`)
        : feedback.models?.length
          ? t('settings.customProviderProbe.modelsReady', { count: feedback.models.length })
          : t('settings.customProviderProbe.empty')

  return (
    <div className="flex min-w-0 items-center justify-end gap-2">
      <span role="status" className="min-w-0 text-right text-xs leading-snug text-muted-foreground">{message}</span>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={t('settings.providers.refreshModels')}
        title={t('settings.providers.refreshModels')}
        disabled={disabled || loading}
        onClick={() => void refresh()}
      >
        <ArrowsClockwise aria-hidden="true" className={loading ? 'animate-spin motion-reduce:animate-none' : undefined} />
      </Button>
    </div>
  )
}
