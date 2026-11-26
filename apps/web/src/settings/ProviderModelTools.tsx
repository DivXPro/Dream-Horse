import { useEffect, useRef, useState } from 'react'
import { Combobox } from '@base-ui/react/combobox'
import { CaretDown } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n/index.js'
import { getAgentProviderModels, probeCustomProvider } from './api.js'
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
                  className="cursor-default rounded-md px-1.5 py-1.5 text-sm [overflow-wrap:anywhere] data-highlighted:bg-muted data-selected:font-medium"
                >
                  {modelLabel(item)}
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
