import { useId, useState, type ReactNode } from 'react'
import { CaretRight, PlugsConnected, Plus, Trash } from '@phosphor-icons/react'
import { SecretInput } from '@/components/SecretInput.js'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { MagpieCatalogPicker } from './MagpieCatalogPicker.js'
import { ProviderModelTools } from './ProviderModelTools.js'
import type { CustomProviderProtocol, ProviderModuleKey, ProviderModuleView, ProviderSettingsView } from './api.js'
import { MASKED_KEY, newCustomProviderDraft, type DraftModule, type DraftProvider } from './provider-draft.js'

const fieldClass = 'flex min-w-0 flex-col gap-2 text-sm font-medium'
const hintClass = 'text-xs font-normal leading-relaxed text-muted-foreground'
const customProtocolLabels = {
  openai: 'settings.providers.customOpenai',
  anthropic: 'settings.providers.customAnthropic',
} as const
const customProtocols = ['openai', 'anthropic'] as const
const providerLogos = new Map([
  ['deepseek', 'deepseek'],
  ['openai', 'openai'],
  ['anthropic', 'anthropic'],
  ['kimi', 'kimi'],
  ['opencode-go', 'opencode'],
  ['magpie', 'magpie'],
  ['seedream', 'volcengine'],
  ['seedance', 'volcengine'],
  ['imagen', 'gemini'],
  ['veo', 'gemini'],
  ['kling', 'kling'],
  ['kling-video', 'kling'],
  ['minimax', 'minimax'],
  ['minimax-video', 'minimax'],
])

function newCustomProviderId() {
  // Web Crypto's randomUUID is limited to secure browser contexts.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `custom-${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function customProviderView(id: string, protocol: CustomProviderProtocol, label: string, local: DraftProvider): ProviderSettingsView {
  return {
    id,
    protocol,
    label,
    envKey: '',
    envKeyAliases: [],
    added: false,
    enabled: local.enabled,
    effectiveEnabled: false,
    hasKey: Boolean(local.apiKey.trim()),
    keySource: 'none',
    baseUrl: local.baseUrl || null,
    model: local.model || null,
    defaultBaseUrl: null,
    defaultModel: null,
  }
}

function validCustomBaseUrl(value: string) {
  const trimmed = value.trim()
  const authority = /^https?:\/\/([^/?#]+)/i.exec(trimmed)?.[1]
  if (!authority || authority.includes('@') || /[?#\\\u0000-\u001f\u007f]/.test(value)) return false
  try {
    new URL(trimmed)
    return true
  } catch {
    return false
  }
}

function providerStatus(provider: ProviderSettingsView, local: DraftProvider) {
  if (!local.enabled) return 'disabled'
  if (provider.effectiveEnabled) return 'enabled'
  return provider.hasKey ? 'keyConfigured' : 'unconfigured'
}

function providerHost(baseUrl: string | null) {
  if (!baseUrl) return ''
  try {
    return new URL(baseUrl).host
  } catch {
    return ''
  }
}

function ProviderLogo({ id, className }: { id: string; className?: string }) {
  const logo = providerLogos.get(id)
  const size = cn('size-4 shrink-0', className)
  return logo ? (
    <img
      src={`/provider-icons/${logo}.svg`}
      alt=""
      draggable={false}
      className={cn(size, 'object-contain [color-scheme:light] dark:[color-scheme:dark]')}
    />
  ) : <PlugsConnected aria-hidden="true" className={size} />
}

function ProviderMark({ id }: { id: string }) {
  return (
    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-fill-subtle text-foreground ring-1 ring-inset ring-border/60">
      <ProviderLogo id={id} className="size-5" />
    </span>
  )
}

function ProviderDialogContent({ children }: { children: ReactNode }) {
  return (
    <DialogContent
      className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl flex-col gap-0 overflow-hidden rounded-2xl p-0 shadow-xl data-open:duration-250 data-closed:duration-150 data-open:zoom-in-96 data-closed:zoom-out-96 motion-reduce:animate-none"
      overlayClassName="data-open:duration-250 data-closed:duration-150 motion-reduce:animate-none"
    >
      {children}
    </DialogContent>
  )
}

function ProviderRow({
  provider,
  local,
  isDefault,
  moduleLabel,
  onChange,
  onRemove,
  saveFeedback,
}: {
  provider: ProviderSettingsView
  local: DraftProvider
  isDefault: boolean
  moduleLabel: string
  onChange: (patch: Partial<DraftProvider>) => void
  onRemove: () => void
  saveFeedback: ReactNode
}) {
  const { t } = useTranslation()
  const rowId = useId()
  const [customChanges, setCustomChanges] = useState<Partial<DraftProvider>>({})
  const status = providerStatus(provider, local)
  const details = [providerHost(local.baseUrl), local.model.trim()].filter(Boolean).join(' · ')
  const rowDescription = [isDefault && `${rowId}-default`, details && `${rowId}-details`, `${rowId}-status`]
    .filter(Boolean).join(' ')

  return (
    <Dialog onOpenChange={(open) => { if (open && provider.protocol) setCustomChanges({}) }}>
      <DialogTrigger
        render={<button type="button" />}
        data-testid={`settings-provider-${provider.id}`}
        aria-labelledby={`${rowId}-name`}
        aria-describedby={rowDescription}
        className="grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_2rem_auto] items-center gap-x-3 px-3 py-3 text-left transition-colors hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:grid-cols-[auto_minmax(0,1fr)_auto_2rem_auto] sm:px-4"
      >
        <ProviderMark id={provider.protocol ?? provider.id} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span id={`${rowId}-name`} className="text-sm font-medium [overflow-wrap:anywhere]">{provider.label}</span>
            {isDefault && (
              <Badge id={`${rowId}-default`} variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                {t('settings.provider.default')}
              </Badge>
            )}
          </span>
          {details && <span id={`${rowId}-details`} className="truncate text-xs text-muted-foreground" title={details}>{details}</span>}
        </span>
        <span
          id={`${rowId}-status`}
          className="col-start-2 row-start-2 flex items-baseline gap-1.5 text-xs text-muted-foreground sm:col-start-3 sm:row-start-1"
        >
          <span aria-hidden="true" className={cn(
            'size-1.5 shrink-0 self-center rounded-full',
            status === 'enabled' && 'bg-emerald-600 dark:bg-emerald-400',
            status === 'unconfigured' && 'bg-amber-600 dark:bg-amber-400',
            (status === 'disabled' || status === 'keyConfigured') && 'bg-muted-foreground/60',
          )} />
          {t(`settings.provider.status.${status}`)}
        </span>
        <CaretRight aria-hidden="true" className="col-start-4 row-start-1 size-4 text-muted-foreground sm:col-start-5" />
      </DialogTrigger>
      <Switch
        aria-label={t('settings.provider.enable', { label: provider.label })}
        checked={local.enabled}
        disabled={!local.added}
        onCheckedChange={(enabled) => onChange({ enabled })}
        className="absolute top-1/2 right-10 -translate-y-1/2 sm:right-11"
      />
      <ProviderDialogContent>
        <ProviderEditor
          provider={provider}
          local={provider.protocol ? { ...local, ...customChanges } : local}
          moduleLabel={moduleLabel}
          onChange={provider.protocol ? (patch) => setCustomChanges((changes) => ({ ...changes, ...patch })) : onChange}
          {...(provider.protocol ? { onDone: () => { if (local.added) onChange(customChanges) } } : {})}
          onRemove={onRemove}
          saveFeedback={saveFeedback}
        />
      </ProviderDialogContent>
    </Dialog>
  )
}

function RemoveProviderButton({ label, disabled, onRemove }: {
  label: string
  disabled: boolean
  onRemove: () => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger
        render={<Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" />}
        disabled={disabled}
      >
        <Trash aria-hidden="true" />
        {t('settings.providers.remove')}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('settings.providers.removeTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('settings.providers.removeDescription', { label })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => { setOpen(false); onRemove() }}>
            {t('settings.providers.remove')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function ProviderEditor({
  provider,
  local,
  moduleLabel,
  onChange,
  onAdd,
  onDone,
  onRemove,
  saveFeedback,
}: {
  provider: ProviderSettingsView
  local: DraftProvider
  moduleLabel: string
  onChange: (patch: Partial<DraftProvider>) => void
  onAdd?: () => void
  onDone?: () => void
  onRemove?: () => void
  saveFeedback?: ReactNode
}) {
  const { t } = useTranslation()
  const custom = local.custom
  const keyMasked = local.keyMasked && local.apiKey === MASKED_KEY
  const savedProviderId = provider.hasKey && !local.keyDirty && (!custom || provider.added) ? provider.id : null
  const probeKey = !savedProviderId && !keyMasked ? local.apiKey.trim() || null : null
  const probeBaseUrl = local.baseUrl.trim() || (provider.modelCatalog ? provider.defaultBaseUrl ?? '' : '')
  const keyHint = custom && provider.keySource === 'none' ? t('settings.providers.customKeyHint') : t(`settings.provider.keyHint.${
    provider.keySource === 'settings'
      ? 'fromSettings'
      : provider.keySource === 'env'
        ? 'fromEnv'
        : provider.authOptional ? 'optional' : 'empty'
  }`, { names: [provider.envKey, ...provider.envKeyAliases].join(' / ') })
  const validBaseUrl = Boolean(custom || provider.modelCatalog) && validCustomBaseUrl(probeBaseUrl)
  const canSubmit = !custom || Boolean(custom.label.trim() && local.model.trim() && validBaseUrl)
  const baseUrlField = (
    <div className="space-y-1">
      <label className={fieldClass}>
        Base URL
        <Input
          value={local.baseUrl}
          placeholder={custom ? 'https://example.com/v1' : provider.defaultBaseUrl ?? 'https://...'}
          maxLength={custom ? 2048 : undefined}
          onChange={(event) => onChange({ baseUrl: event.target.value })}
        />
      </label>
      {custom && (
        <p className={hintClass}>{t(custom.protocol === 'anthropic' ? 'settings.providers.customAnthropicUrl' : 'settings.providers.customOpenaiUrl')}</p>
      )}
    </div>
  )


  return (
    <>
      <header className="flex shrink-0 items-center gap-3 border-b border-border/60 px-5 py-4 sm:px-6">
        <ProviderMark id={provider.protocol ?? provider.id} />
        <div className="min-w-0">
          <DialogTitle className="text-base font-semibold [overflow-wrap:anywhere]">{provider.label}</DialogTitle>
          <DialogDescription className="text-xs">{custom && !onAdd ? t(customProtocolLabels[custom.protocol]) : moduleLabel}</DialogDescription>
        </div>
      </header>
      <fieldset disabled={onRemove !== undefined && !local.added} className="min-h-0 min-w-0 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
        {custom && (
          <label className={fieldClass}>
            {t('settings.providers.customName')}
            <Input
              autoFocus={onAdd !== undefined}
              value={custom.label}
              maxLength={80}
              onChange={(event) => onChange({ custom: { ...custom, label: event.target.value } })}
            />
          </label>
        )}
        {custom && baseUrlField}
        <div className={fieldClass}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span>API Key</span>
            {provider.envKey && <code className="text-xs font-normal break-all text-muted-foreground">{provider.envKey}</code>}
          </div>
          <SecretInput
            label={provider.label}
            value={local.apiKey}
            placeholder={keyHint}
            masked={keyMasked}
            autoFocus={!custom && onAdd !== undefined}
            onValueChange={(value) => onChange({
              apiKey: keyMasked ? value.replace(/•/g, '') : value,
              keyDirty: true,
              keyMasked: false,
            })}
            onClearRequest={() => onChange({ apiKey: '', keyDirty: true, keyMasked: false })}
          />
          {provider.id === 'magpie' && !provider.authOptional && (
            <span className={hintClass}>{t('settings.provider.magpieKeyHint')}</span>
          )}
          <span className={hintClass}>{t('settings.provider.keyNote')}</span>
        </div>
        {!custom && baseUrlField}
        {(custom || provider.defaultModel !== null || provider.model !== null) && (
          <div className="space-y-1">
            <label className={fieldClass}>
              {t('settings.fields.model')}
              <Input
                value={local.model}
                placeholder={provider.defaultModel ?? ''}
                maxLength={custom ? 200 : undefined}
                onChange={(event) => onChange({ model: event.target.value })}
              />
            </label>
            {custom && <p className={hintClass}>{t('settings.providers.customModelHint')}</p>}
          </div>
        )}
        {(custom || provider.modelCatalog) && (
          <ProviderModelTools
            target={custom ? { protocol: custom.protocol, savedProviderId } : { providerId: provider.id }}
            baseUrl={probeBaseUrl}
            apiKey={probeKey}
            canProbe={validBaseUrl && Boolean(savedProviderId || probeKey) && (!onRemove || local.added)}
            value={local.model}
            onSelect={(model) => onChange({ model })}
          />
        )}
        {provider.id === 'magpie' && (
          <MagpieCatalogPicker
            baseUrl={provider.baseUrl}
            keySource={provider.keySource}
            keyDirty={local.keyDirty}
            value={local.model}
            onSelect={(model) => onChange({ model })}
          />
        )}
      </fieldset>
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-fill-subtle px-5 py-3 sm:px-6">
        {onRemove && <RemoveProviderButton label={provider.label} disabled={!provider.added || !local.added} onRemove={onRemove} />}
        {saveFeedback}
        <div className="ml-auto flex gap-2">
          {(onAdd || onDone) && <DialogClose size="sm">{t('common.cancel')}</DialogClose>}
          <DialogClose variant="default" size="sm" disabled={!canSubmit} onClick={onAdd ?? onDone}>
            {t(onAdd ? 'settings.providers.add' : 'settings.actions.done')}
          </DialogClose>
        </div>
      </footer>
    </>
  )
}

function ProviderChoice({ logo, label, onClick }: { logo: string; label: string; onClick: () => void }) {
  return (
    <li>
      <Button
        variant="outline"
        className="h-auto min-h-13 w-full justify-start gap-2.5 px-2.5 py-2 text-left whitespace-normal"
        onClick={onClick}
      >
        <ProviderMark id={logo} />
        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      </Button>
    </li>
  )
}

function AddProviderDialog({
  providers,
  allowCustom,
  draft,
  moduleLabel,
  onAdd,
}: {
  providers: ProviderSettingsView[]
  allowCustom: boolean
  draft: DraftModule
  moduleLabel: string
  onAdd: (id: string, configuration: DraftProvider) => void
}) {
  const { t } = useTranslation()
  const [selection, setSelection] = useState<{ provider: ProviderSettingsView; local: DraftProvider } | null>(null)

  function chooseCustom(protocol: CustomProviderProtocol) {
    const local = newCustomProviderDraft(protocol)
    const provider = customProviderView(newCustomProviderId(), protocol, t(customProtocolLabels[protocol]), local)
    setSelection({ provider, local })
  }

  return (
    <Dialog onOpenChange={(open) => { if (open) setSelection(null) }}>
      <DialogTrigger render={<Button variant="outline" size="sm" />} disabled={providers.length === 0 && !allowCustom}>
        <Plus aria-hidden="true" />
        {t('settings.providers.add')}
      </DialogTrigger>
      <ProviderDialogContent>
        {selection ? (
          <ProviderEditor
            provider={selection.provider}
            local={selection.local}
            moduleLabel={moduleLabel}
            onChange={(patch) => setSelection({ ...selection, local: { ...selection.local, ...patch } })}
            onAdd={() => onAdd(selection.provider.id, selection.local)}
          />
        ) : (
          <>
            <header className="shrink-0 space-y-1 border-b border-border/60 px-5 py-4 sm:px-6">
              <DialogTitle className="text-base font-semibold">{t('settings.providers.addTitle')}</DialogTitle>
              <DialogDescription className="text-xs">{t('settings.providers.addDescription')}</DialogDescription>
            </header>
            <div className="min-h-0 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
              {providers.length > 0 && (
                <ul aria-label={t('settings.providers.available')} role="list" className="grid gap-2 sm:grid-cols-2">
                  {providers.map((provider) => (
                    <ProviderChoice
                      key={provider.id}
                      logo={provider.id}
                      label={provider.label}
                      onClick={() => setSelection({ provider, local: draft.providers[provider.id]! })}
                    />
                  ))}
                </ul>
              )}
              {allowCustom && (
                <section aria-label={t('settings.providers.custom')} className="space-y-2">
                  <h3 className="text-sm font-semibold">{t('settings.providers.custom')}</h3>
                  <ul role="list" className="grid gap-2 sm:grid-cols-2">
                    {customProtocols.map((protocol) => (
                      <ProviderChoice key={protocol} logo={protocol} label={t(customProtocolLabels[protocol])} onClick={() => chooseCustom(protocol)} />
                    ))}
                  </ul>
                </section>
              )}
            </div>
            <footer className="flex shrink-0 justify-end border-t border-border/60 bg-fill-subtle px-5 py-3 sm:px-6">
              <DialogClose size="sm">{t('common.cancel')}</DialogClose>
            </footer>
          </>
        )}
      </ProviderDialogContent>
    </Dialog>
  )
}

export function ProviderSettingsPanel({
  moduleKey,
  module,
  draft,
  onChange,
  saveFeedback,
}: {
  moduleKey: ProviderModuleKey
  module: ProviderModuleView
  draft: DraftModule
  onChange: (next: DraftModule) => void
  saveFeedback: ReactNode
}) {
  const { t } = useTranslation()
  const defaultProviderLabel = t('settings.fields.defaultProvider')
  const providersLabel = t('settings.providers.list')
  const moduleLabel = t(`settings.modules.${moduleKey}.label`)
  const knownIds = new Set(module.providers.map(({ id }) => id))
  const listed = module.providers.flatMap((provider) => {
    const local = draft.providers[provider.id]
    if (!local || (!provider.added && !local.added)) return []
    return [local.custom ? { ...provider, label: local.custom.label.trim() } : provider]
  })
  if (moduleKey === 'agentLlm') {
    for (const [id, local] of Object.entries(draft.providers)) {
      if (local.custom && local.added && !knownIds.has(id)) {
        listed.push(customProviderView(id, local.custom.protocol, local.custom.label.trim(), local))
      }
    }
  }
  const added = listed.filter(({ id }) => draft.providers[id]?.added)
  const available = module.providers.filter(({ id, added }) => !added && !draft.providers[id]?.added)
  const defaultProvider = added.find(({ id }) => id === draft.defaultProvider)

  const updateProvider = (id: string, patch: Partial<DraftProvider>) => onChange({
    ...draft,
    defaultProvider: patch.added === false && draft.defaultProvider === id
      ? module.defaultProvider ?? ''
      : draft.defaultProvider,
    providers: {
      ...draft.providers,
      [id]: { ...draft.providers[id]!, ...patch },
    },
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-lg flex-1 basis-60 text-sm leading-relaxed text-pretty text-muted-foreground">
          {t(`settings.modules.${moduleKey}.description`)}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">{defaultProviderLabel}</span>
          <Select
            value={defaultProvider?.id ?? null}
            onValueChange={(value) => onChange({ ...draft, defaultProvider: value ?? '' })}
            disabled={added.length === 0}
          >
            <SelectTrigger aria-label={defaultProviderLabel} className="min-w-32 max-w-full bg-card">
              {defaultProvider && <ProviderLogo id={defaultProvider.protocol ?? defaultProvider.id} />}
              <span className="min-w-0 flex-1 truncate text-left text-foreground">
                {defaultProvider?.label ?? t('settings.fields.unselected')}
              </span>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} align="end" className="w-max">
              {added.map((provider) => {
                const usable = provider.effectiveEnabled && draft.providers[provider.id]?.enabled
                return (
                  <SelectItem key={provider.id} value={provider.id} disabled={!usable}>
                    <ProviderLogo id={provider.protocol ?? provider.id} />
                    <span>{provider.label}{!usable ? t('settings.provider.notConfigured') : ''}</span>
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
        </div>
      </div>
      <section aria-label={providersLabel} className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{providersLabel}</h3>
          <AddProviderDialog
            providers={available}
            allowCustom={moduleKey === 'agentLlm'}
            draft={draft}
            moduleLabel={moduleLabel}
            onAdd={(id, configuration) => updateProvider(id, { ...configuration, added: true })}
          />
        </div>
        {listed.length > 0 ? (
          <ul aria-label={providersLabel} role="list" className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-card">
            {listed.map((provider) => (
              <li key={provider.id} className="relative">
                <ProviderRow
                  provider={provider}
                  local={draft.providers[provider.id]!}
                  isDefault={provider.id === draft.defaultProvider}
                  moduleLabel={moduleLabel}
                  onChange={(patch) => updateProvider(provider.id, patch)}
                  onRemove={() => updateProvider(provider.id, { added: false })}
                  saveFeedback={saveFeedback}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed px-4 py-4 text-sm text-muted-foreground">
            {t('settings.providers.empty')}
          </p>
        )}
      </section>
      {moduleKey !== 'agentLlm' && (
        <label className={cn(fieldClass, 'border-t border-border/60 pt-5')}>
          {t('settings.fields.publicBaseUrl')}
          <Input
            value={draft.publicBaseUrl}
            placeholder={module.publicBaseUrl ?? 'https://your-domain.example'}
            className="max-w-md bg-card"
            onChange={(event) => onChange({ ...draft, publicBaseUrl: event.target.value })}
          />
          <span className={hintClass}>{t('settings.fields.publicBaseUrlHint')}</span>
        </label>
      )}
    </div>
  )
}
