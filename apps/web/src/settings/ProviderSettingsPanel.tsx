import { useId, useState, type ReactNode } from 'react'
import { CaretDown, DotsThree, PlugsConnected, Plus } from '@phosphor-icons/react'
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { MagpieCatalogPicker } from './MagpieCatalogPicker.js'
import { DefaultModelPicker, ProviderModelList } from './ModelSettingsControls.js'
import { ModelCatalogRefresh, ProviderModelTools } from './ProviderModelTools.js'
import { LibTVAuthorization, type useLibTVAuthorization } from './LibTVAuthorization.js'
import type { CustomProviderModel, CustomProviderProtocol, ModelSelection, ProviderModuleKey, ProviderSettingsResponse, ProviderSettingsView } from './api.js'
import { canUseProvider, hasLibTVConnection, isCanvasUuid, MASKED_KEY, newCustomProviderDraft, providerModels, registerModel, type Draft, type DraftProvider } from './provider-draft.js'

const fieldClass = 'flex min-w-0 flex-col gap-2 text-sm font-medium'
const hintClass = 'text-xs font-normal leading-relaxed text-muted-foreground'
const preferenceRowClass = 'grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,17rem)] sm:items-center sm:gap-8'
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
  ['volcengine', 'volcengine'],
  ['imagen', 'gemini'],
  ['veo', 'gemini'],
  ['google', 'gemini'],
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

function ProviderLogo({ id, className }: { id: string; className?: string }) {
  const logo = providerLogos.get(id)
  const src = id === 'higgsfield' ? '/magnific-icons/icons/higgsfield.svg' : logo && `/provider-icons/${logo}.svg`
  const size = cn('size-4 shrink-0', className)
  return src ? (
    <img
      src={src}
      alt=""
      draggable={false}
      className={cn(size, 'object-contain [color-scheme:light] dark:[color-scheme:dark]')}
    />
  ) : <PlugsConnected aria-hidden="true" className={size} />
}

function PreferenceRow({ label, description, children }: {
  label: string
  description: string
  children: ReactNode
}) {
  return (
    <div className={preferenceRowClass}>
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  )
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

function ProviderEditor({
  provider,
  local,
  moduleLabel,
  onChange,
  onAdd,
  saveFeedback,
}: {
  provider: ProviderSettingsView
  local: DraftProvider
  moduleLabel: string
  onChange: (patch: Partial<DraftProvider>) => void
  onAdd?: () => void
  saveFeedback?: ReactNode
}) {
  const { t } = useTranslation()
  const [modelId, setModelId] = useState('')
  const custom = local.custom
  const isLlm = local.modelIds !== undefined
  const legacyModelField = !provider.models && (isLlm || provider.defaultModel !== null || provider.model !== null)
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
  const canSubmit = !custom || Boolean(custom.label.trim() && (local.model.trim() || local.modelIds?.length) && validBaseUrl)
  const addModel = (model: string, prefer = false) => onChange(registerModel(local, model, prefer))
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
      <fieldset className="min-h-0 min-w-0 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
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
          {provider.id === 'higgsfield' && <span className={hintClass}>{t('settings.fields.higgsfieldKeyHint')}</span>}
          <span className={hintClass}>{t('settings.provider.keyNote')}</span>
        </div>
        {!custom && baseUrlField}
        {isLlm && (
          <ProviderModelList provider={provider} local={local} onChange={onChange} chooseDefault
            heading={<h3 className="text-sm font-medium">{t('settings.models.registered')}</h3>} />
        )}
        {legacyModelField && (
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
        {isLlm && (
          <div className="flex flex-wrap items-end gap-2">
            <label className={cn(fieldClass, 'min-w-36 flex-1')}>
              {t('settings.models.modelId')}
              <Input value={modelId} maxLength={200} onChange={(event) => setModelId(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && modelId.trim()) {
                    event.preventDefault()
                    addModel(modelId)
                    setModelId('')
                  }
                }} />
            </label>
            <Button type="button" variant="outline" disabled={!modelId.trim()}
              onClick={() => { addModel(modelId); setModelId('') }}>
              {t('settings.models.addModel')}
            </Button>
          </div>
        )}
        {(custom || provider.modelCatalog) && (
          <ProviderModelTools
            target={custom ? { protocol: custom.protocol, savedProviderId } : { providerId: provider.id }}
            baseUrl={probeBaseUrl}
            apiKey={probeKey}
            canProbe={validBaseUrl && Boolean(savedProviderId || probeKey)}
            value={local.model}
            onSelect={(model) => addModel(model, !provider.models)}
          />
        )}
        {provider.id === 'magpie' && (
          <MagpieCatalogPicker
            baseUrl={provider.baseUrl}
            keySource={provider.keySource}
            keyDirty={local.keyDirty}
            value={local.model}
            onSelect={(model) => addModel(model, !provider.models)}
          />
        )}
      </fieldset>
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-fill-subtle px-5 py-3 sm:px-6">
        {saveFeedback}
        <div className="ml-auto flex gap-2">
          {onAdd && <DialogClose size="sm">{t('common.cancel')}</DialogClose>}
          <DialogClose variant="default" size="sm" disabled={!canSubmit} onClick={onAdd}>
            {t('settings.providers.add')}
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

type ProviderConnection = { moduleKey: ProviderModuleKey; provider: ProviderSettingsView; local: DraftProvider }

function AddProviderDialog({ providers, allowCustom, onAdd }: {
  providers: ProviderConnection[]
  allowCustom: boolean
  onAdd: (selection: ProviderConnection) => void
}) {
  const { t } = useTranslation()
  const [selection, setSelection] = useState<ProviderConnection | null>(null)

  function chooseCustom(protocol: CustomProviderProtocol) {
    const local = newCustomProviderDraft(protocol)
    const provider = customProviderView(newCustomProviderId(), protocol, t(customProtocolLabels[protocol]), local)
    setSelection({ moduleKey: 'agentLlm', provider, local })
  }

  return (
    <Dialog onOpenChange={(open) => { if (open) setSelection(null) }}>
      <DialogTrigger render={<Button variant="outline" size="sm" />} disabled={providers.length === 0 && !allowCustom}>
        <Plus aria-hidden="true" />
        {t(allowCustom ? 'settings.providers.add' : 'settings.models.addMediaProvider')}
      </DialogTrigger>
      <ProviderDialogContent>
        {selection ? (
          <ProviderEditor
            provider={selection.provider}
            local={selection.local}
            moduleLabel={t(`settings.modules.${selection.moduleKey}.label`)}
            onChange={(patch) => setSelection({ ...selection, local: { ...selection.local, ...patch } })}
            onAdd={() => onAdd(selection)}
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
                  {providers.map((connection) => (
                    <ProviderChoice
                      key={`${connection.moduleKey}:${connection.provider.id}`}
                      logo={connection.provider.id}
                      label={allowCustom ? connection.provider.label :
                        `${connection.provider.label} · ${t(`settings.modules.${connection.moduleKey}.label`)}`}
                      onClick={() => setSelection(connection)}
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

const MEDIA_MODULES = ['imageGen', 'videoGen'] as const
const supplierIds: Record<string, string> = {
  seedream: 'volcengine',
  seedance: 'volcengine',
  imagen: 'google',
  veo: 'google',
  'kling-video': 'kling',
  'minimax-video': 'minimax',
}

function modelSelection(draft: Draft[ProviderModuleKey]): ModelSelection | null {
  const provider = draft.defaultProvider
  const model = draft.providers[provider]?.model
  return provider && model ? { provider, model } : null
}

function groupModels(connections: ProviderConnection[], supplierFor: (provider: ProviderSettingsView) => { id: string; label: string }) {
  const groups = new Map<string, {
    id: string
    label: string
    models: { label: string; selection: ModelSelection }[]
  }>()
  for (const { provider, local } of connections) {
    if (!canUseProvider(local, provider)) continue
    const supplier = supplierFor(provider)
    const group = groups.get(supplier.id) ?? { ...supplier, models: [] }
    for (const { id, label, enabled } of providerModels(provider, local)) {
      if (enabled) group.models.push({ label, selection: { provider: provider.id, model: id } })
    }
    groups.set(supplier.id, group)
  }
  return [...groups.values()]
}

type MediaSupplierGroup = { id: string; label: string; connections: ProviderConnection[] }
type MediaProviderUpdate = { connection: ProviderConnection; patch: Partial<DraftProvider> }

function mediaSupplierGroups(
  connections: ProviderConnection[],
  supplierFor: (provider: ProviderSettingsView) => { id: string; label: string },
) {
  const groups = new Map<string, MediaSupplierGroup>()
  for (const connection of connections) {
    const supplier = supplierFor(connection.provider)
    const group = groups.get(supplier.id) ?? { ...supplier, connections: [] }
    group.connections.push(connection)
    groups.set(supplier.id, group)
  }
  return [...groups.values()]
}

function supplierStatus(connections: ProviderConnection[]) {
  const statuses = connections.filter(({ local }) => local.added)
    .map(({ provider, local }) => providerStatus(provider, local))
  return statuses.includes('enabled') ? 'enabled'
    : statuses.includes('keyConfigured') ? 'keyConfigured'
      : statuses.includes('unconfigured') ? 'unconfigured'
        : 'disabled'
}

function supplierModelRows(supplier: MediaSupplierGroup) {
  return supplier.connections.flatMap((connection) => providerModels(connection.provider, connection.local)
    .map((model) => ({
      connection,
      model,
      key: `${connection.moduleKey}:${connection.provider.id}:${model.id}`,
      checked: connection.local.added && connection.local.enabled && model.enabled,
    })))
}

type SupplierModelRow = ReturnType<typeof supplierModelRows>[number]

function SupplierModelTable({ label, rows, onCheckedChange, showModule = true, defaultModelId }: {
  label: string
  rows: SupplierModelRow[]
  onCheckedChange: (row: SupplierModelRow, checked: boolean) => void
  showModule?: boolean
  defaultModelId?: string
}) {
  const { t } = useTranslation()
  return (
    <table className="w-full table-fixed border-collapse" aria-label={`${label} ${t('settings.fields.model')}`}>
      <thead>
        <tr className="border-b border-border/60 text-left text-xs text-muted-foreground">
          <th scope="col" className={cn('py-2.5 pr-2 font-medium', showModule ? 'w-[54%]' : 'w-auto')}>{t('settings.fields.model')}</th>
          {showModule && (
            <th scope="col" className="py-2.5 pr-2 font-medium [overflow-wrap:anywhere]">{t('settings.providers.capabilities')}</th>
          )}
          <th scope="col" className="w-14 py-2.5 text-center font-medium [overflow-wrap:anywhere]">{t('settings.providers.enabled')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} className="border-b border-border/50 last:border-0">
            <td className="h-12 py-2 pr-2 text-sm font-medium [overflow-wrap:anywhere]">
              <span className="flex flex-wrap items-center gap-1.5">
                <span>{row.model.label}</span>
                {defaultModelId === row.model.id && (
                  <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">{t('settings.provider.default')}</Badge>
                )}
              </span>
            </td>
            {showModule && (
              <td className="py-2 pr-2">
                <Badge variant="secondary" className="h-auto max-w-full rounded-md py-0.5 text-[11px] whitespace-normal [overflow-wrap:anywhere]">
                  {t(`settings.modules.${row.connection.moduleKey}.label`)}
                </Badge>
              </td>
            )}
            <td className="py-2 text-center">
              <Switch
                aria-label={t('settings.provider.enable', { label: row.model.label })}
                checked={row.checked}
                onCheckedChange={(checked) => onCheckedChange(row, checked)}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function SupplierConnectionFields({ connection, supplierLabel, multiple, onChange, libtvControl }: {
  connection: ProviderConnection
  supplierLabel: string
  multiple: boolean
  onChange: (connection: ProviderConnection, patch: Partial<DraftProvider>) => void
  libtvControl?: ReactNode
}) {
  const { t } = useTranslation()
  const { provider, local, moduleKey } = connection
  const moduleLabel = t(`settings.modules.${moduleKey}.label`)
  const keyMasked = local.keyMasked && local.apiKey === MASKED_KEY
  const keyHint = t(`settings.provider.keyHint.${
    provider.keySource === 'settings'
      ? 'fromSettings'
      : provider.keySource === 'env'
        ? 'fromEnv'
        : provider.authOptional ? 'optional' : 'empty'
  }`, { names: [provider.envKey, ...provider.envKeyAliases].join(' / ') })
  const baseUrlLabel = multiple ? `Base URL · ${moduleLabel}` : 'Base URL'
  const updateConnection = (patch: Partial<DraftProvider>) => onChange(connection, local.added ? patch : {
    added: true,
    disabledModels: providerModels(provider, local).map(({ id }) => id),
    ...patch,
  })
  return (
    <section className="space-y-3 rounded-lg border border-border/70 bg-card p-3.5">
      {multiple && <h3 className="text-sm font-medium">{moduleLabel}</h3>}
      {provider.id === 'libtv' ? libtvControl : <div className={fieldClass}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span>API Key</span>
          {provider.envKey && <code className="text-xs font-normal break-all text-muted-foreground">{provider.envKey}</code>}
        </div>
        <SecretInput
          label={multiple ? `${supplierLabel} · ${moduleLabel}` : supplierLabel}
          value={local.apiKey}
          placeholder={keyHint}
          masked={keyMasked}
          onValueChange={(value) => updateConnection({
            apiKey: keyMasked ? value.replace(/•/g, '') : value,
            keyDirty: true,
            keyMasked: false,
          })}
          onClearRequest={() => updateConnection({ apiKey: '', keyDirty: true, keyMasked: false })}
        />
        {provider.id === 'higgsfield' && <span className={hintClass}>{t('settings.fields.higgsfieldKeyHint')}</span>}
        <span className={hintClass}>{t('settings.provider.keyNote')}</span>
      </div>}
      {provider.id === 'libtv' ? (
        <label className={fieldClass}>
          LibTV Canvas UUID
          <Input
            value={local.projectId ?? ''}
            placeholder="LIBTV_PROJECT_ID"
            onChange={(event) => updateConnection({ projectId: event.target.value })}
          />
        </label>
      ) : (
        <label className={fieldClass}>
          {baseUrlLabel}
          <Input
            aria-label={baseUrlLabel}
            value={local.baseUrl}
            placeholder={provider.defaultBaseUrl ?? 'https://...'}
            onChange={(event) => updateConnection({ baseUrl: event.target.value })}
          />
        </label>
      )}
    </section>
  )
}

function SupplierConfigDialog({ supplier, open, onOpenChange, onChange, saveFeedback, libtvControl }: {
  supplier: MediaSupplierGroup
  open: boolean
  onOpenChange: (open: boolean) => void
  onChange: (connection: ProviderConnection, patch: Partial<DraftProvider>) => void
  saveFeedback: ReactNode
  libtvControl: ReactNode
}) {
  const { t } = useTranslation()
  const first = supplier.connections[0]!
  const shared = supplier.connections.every(({ provider }) => provider.id === first.provider.id)
  const editable = shared
    ? [supplier.connections.find(({ local }) => local.added) ?? first]
    : supplier.connections
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ProviderDialogContent>
        <header className="flex shrink-0 items-center gap-3 border-b border-border/60 px-5 py-4 sm:px-6">
          <ProviderMark id={supplier.id} />
          <div className="min-w-0">
            <DialogTitle className="text-base font-semibold">{supplier.label}</DialogTitle>
            <DialogDescription className="text-xs">{t('settings.models.media')}</DialogDescription>
          </div>
        </header>
        <div className="min-h-0 space-y-3 overflow-y-auto px-5 py-4 sm:px-6">
          {editable.map((connection) => (
            <SupplierConnectionFields
              key={`${connection.moduleKey}:${connection.provider.id}`}
              connection={connection}
              supplierLabel={supplier.label}
              multiple={!shared}
              onChange={onChange}
              libtvControl={libtvControl}
            />
          ))}
        </div>
        <footer className="flex shrink-0 flex-wrap items-center gap-3 border-t border-border/60 bg-fill-subtle px-5 py-3 sm:px-6">
          {saveFeedback}
          <DialogClose variant="default" size="sm" className="ml-auto">{t('settings.actions.done')}</DialogClose>
        </footer>
      </ProviderDialogContent>
    </Dialog>
  )
}

function MediaSupplierCard({ supplier, defaultExpanded, onChange, onRemove, saveFeedback, libtvControl }: {
  supplier: MediaSupplierGroup
  defaultExpanded: boolean
  onChange: (connection: ProviderConnection, patch: Partial<DraftProvider>) => void
  onRemove: () => void
  saveFeedback: ReactNode
  libtvControl: ReactNode
}) {
  const { t } = useTranslation()
  const bodyId = useId()
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [configOpen, setConfigOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const status = supplierStatus(supplier.connections)
  const rows = supplierModelRows(supplier)
  const enabled = rows.filter(({ checked }) => checked).length

  function toggleModel({ connection, model }: SupplierModelRow, checked: boolean) {
    const { local } = connection
    const disabledModels = local.added && local.enabled
      ? local.disabledModels
      : providerModels(connection.provider, local).map(({ id }) => id)
    onChange(connection, {
      ...(checked ? { added: true, enabled: true } : {}),
      disabledModels: checked
        ? disabledModels.filter((id) => id !== model.id)
        : [...new Set([...disabledModels, model.id])],
    })
  }

  return (
    <>
      <div role="group" aria-label={supplier.label}>
        <div className="flex items-center gap-1.5 pr-1 sm:pr-2">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={bodyId}
            aria-labelledby={`${bodyId}-name`}
            aria-describedby={`${bodyId}-count ${bodyId}-status`}
            onClick={() => setExpanded((value) => !value)}
            className="group/supplier flex min-h-[4.375rem] min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left transition-colors hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:gap-3 sm:px-2"
          >
            <ProviderMark id={supplier.id} />
            <span className="min-w-0 flex-1">
              <span id={`${bodyId}-name`} className="block text-sm font-semibold">{supplier.label}</span>
              <span id={`${bodyId}-count`} className="mt-0.5 block text-xs text-muted-foreground">
                {t('settings.providers.enabledModels', { enabled, total: rows.length })}
              </span>
            </span>
            <span id={`${bodyId}-status`} className="flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
              <span aria-hidden="true" className={cn(
                'size-1.5 rounded-full',
                status === 'enabled' && 'bg-emerald-600 dark:bg-emerald-400',
                status === 'unconfigured' && 'bg-amber-600 dark:bg-amber-400',
                (status === 'disabled' || status === 'keyConfigured') && 'bg-muted-foreground/60',
              )} />
              <span className="max-sm:sr-only">
                {t(status === 'keyConfigured' && supplier.connections.some(({ provider }) => provider.oauthConnected)
                  ? 'settings.libtv.connected' : `settings.provider.status.${status}`)}
              </span>
            </span>
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg border border-border/70 text-muted-foreground group-hover/supplier:text-foreground">
              <CaretDown className={cn('size-4 transition-transform motion-reduce:transition-none', expanded && 'rotate-180')} />
            </span>
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="outline" size="icon" className="border-border/70 dark:border-border/70" />}
              aria-label={`${supplier.label} ${t('settings.providers.actions')}`}
            >
              <DotsThree aria-hidden="true" weight="bold" className="size-5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-32">
              <DropdownMenuItem onClick={() => setConfigOpen(true)}>
                {t('settings.providers.configure')}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-destructive focus:text-destructive focus:**:text-destructive"
                onClick={() => setDeleteOpen(true)}
              >
                {t('common.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {expanded && (
          <div id={bodyId} className="mx-1 mb-3 rounded-lg bg-fill-subtle px-3 sm:mr-2 sm:ml-14">
            <SupplierModelTable label={supplier.label} rows={rows} onCheckedChange={toggleModel} />
          </div>
        )}
      </div>
      <SupplierConfigDialog
        supplier={supplier}
        open={configOpen}
        onOpenChange={setConfigOpen}
        onChange={onChange}
        saveFeedback={saveFeedback}
        libtvControl={libtvControl}
      />
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings.providers.removeTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.providers.removeDescription', { label: supplier.label })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={onRemove}
            >
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function LanguageModelAdder({ local, onChange }: {
  local: DraftProvider
  onChange: (patch: Partial<DraftProvider>) => void
}) {
  const { t } = useTranslation()
  const [modelId, setModelId] = useState('')

  function add() {
    if (!modelId.trim()) return
    onChange(registerModel(local, modelId, !local.model.trim()))
    setModelId('')
  }

  return (
    <div className="flex items-end gap-2 border-t border-border/60 py-3">
      <label className={cn(fieldClass, 'min-w-0 flex-1 text-xs')}>
        {t('settings.models.modelId')}
        <Input
          value={modelId}
          maxLength={200}
          onChange={(event) => setModelId(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              add()
            }
          }}
        />
      </label>
      <Button type="button" size="sm" variant="outline" disabled={!modelId.trim()} onClick={add}>
        {t('settings.models.addModel')}
      </Button>
    </div>
  )
}

function LanguageProviderConfigDialog({ connection, open, onOpenChange, onChange, saveFeedback }: {
  connection: ProviderConnection
  open: boolean
  onOpenChange: (open: boolean) => void
  onChange: (connection: ProviderConnection, patch: Partial<DraftProvider>) => void
  saveFeedback: ReactNode
}) {
  const { t } = useTranslation()
  const { provider, local } = connection
  const custom = local.custom
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ProviderDialogContent>
        <header className="flex shrink-0 items-center gap-3 border-b border-border/60 px-5 py-4 sm:px-6">
          <ProviderMark id={provider.protocol ?? provider.id} />
          <div className="min-w-0">
            <DialogTitle className="text-base font-semibold [overflow-wrap:anywhere]">{provider.label}</DialogTitle>
            <DialogDescription className="text-xs">
              {custom ? t(customProtocolLabels[custom.protocol]) : t('settings.models.language')}
            </DialogDescription>
          </div>
        </header>
        <div className="min-h-0 space-y-3 overflow-y-auto px-5 py-4 sm:px-6">
          {custom && (
            <label className={fieldClass}>
              {t('settings.providers.customName')}
              <Input
                value={custom.label}
                maxLength={80}
                onChange={(event) => onChange(connection, { custom: { ...custom, label: event.target.value } })}
              />
            </label>
          )}
          <SupplierConnectionFields
            connection={connection}
            supplierLabel={provider.label}
            multiple={false}
            onChange={onChange}
          />
        </div>
        <footer className="flex shrink-0 flex-wrap items-center gap-3 border-t border-border/60 bg-fill-subtle px-5 py-3 sm:px-6">
          {saveFeedback}
          <DialogClose variant="default" size="sm" className="ml-auto">{t('settings.actions.done')}</DialogClose>
        </footer>
      </ProviderDialogContent>
    </Dialog>
  )
}

function LanguageProviderCard({ connection, defaultExpanded, isDefaultProvider, onChange, onRemove, onClearDefault, saveFeedback }: {
  connection: ProviderConnection
  defaultExpanded: boolean
  isDefaultProvider: boolean
  onChange: (connection: ProviderConnection, patch: Partial<DraftProvider>) => void
  onRemove: () => void
  onClearDefault: () => void
  saveFeedback: ReactNode
}) {
  const { t } = useTranslation()
  const { provider, local } = connection
  const bodyId = useId()
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [configOpen, setConfigOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [catalog, setCatalog] = useState<{ baseUrl: string; models: CustomProviderModel[] }>()
  const baseUrl = local.baseUrl.trim() || provider.defaultBaseUrl || ''
  const models = providerModels(provider, local)
  const discovered = new Map(
    catalog?.baseUrl === baseUrl ? catalog.models.map(({ id, name }) => [id, name]) : [],
  )
  const registered = new Map(models.map((model) => [model.id, model]))
  const modelIds = new Set([...registered.keys(), ...discovered.keys()])
  const rows = Array.from(modelIds, (id) => ({
    connection,
    model: {
      id,
      label: discovered.get(id) ?? registered.get(id)?.label ?? id,
      enabled: registered.get(id)?.enabled ?? false,
    },
    key: `${connection.moduleKey}:${provider.id}:${id}`,
    checked: local.added && local.enabled && (registered.get(id)?.enabled ?? false),
  }))
  const enabled = rows.filter(({ checked }) => checked).length
  const status = supplierStatus([connection])

  function toggleModel(row: SupplierModelRow, checked: boolean) {
    const { id } = row.model
    if (checked) {
      onChange(connection, {
        ...registerModel(local, id, !registered.get(local.model)?.enabled),
        enabled: true,
      })
      return
    }
    const nextModel = models.find((model) => model.id !== id && model.enabled)
    onChange(connection, {
      disabledModels: [...new Set([...local.disabledModels, id])],
      ...(!nextModel ? { enabled: false } : {}),
      ...(nextModel && local.model === id ? { model: nextModel.id } : {}),
    })
    if (!nextModel && isDefaultProvider) onClearDefault()
  }

  return (
    <>
      <div role="group" aria-label={provider.label}>
        <div className="flex items-center gap-1.5 pr-1 sm:pr-2">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={bodyId}
            aria-labelledby={`${bodyId}-name`}
            aria-describedby={`${bodyId}-count ${bodyId}-status`}
            data-testid={`settings-provider-${provider.id}`}
            onClick={() => setExpanded((value) => !value)}
            className="group/supplier flex min-h-[4.375rem] min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left transition-colors hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:gap-3 sm:px-2"
          >
            <ProviderMark id={provider.protocol ?? provider.id} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-1.5">
                <span id={`${bodyId}-name`} className="block text-sm font-semibold [overflow-wrap:anywhere]">{provider.label}</span>
                {isDefaultProvider && (
                  <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">{t('settings.provider.default')}</Badge>
                )}
              </span>
              <span id={`${bodyId}-count`} className="mt-0.5 block text-xs text-muted-foreground">
                {t('settings.providers.enabledModels', { enabled, total: rows.length })}
              </span>
            </span>
            <span id={`${bodyId}-status`} className="flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
              <span aria-hidden="true" className={cn(
                'size-1.5 rounded-full',
                status === 'enabled' && 'bg-emerald-600 dark:bg-emerald-400',
                status === 'unconfigured' && 'bg-amber-600 dark:bg-amber-400',
                (status === 'disabled' || status === 'keyConfigured') && 'bg-muted-foreground/60',
              )} />
              <span className="max-sm:sr-only">{t(`settings.provider.status.${status}`)}</span>
            </span>
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg border border-border/70 text-muted-foreground group-hover/supplier:text-foreground">
              <CaretDown className={cn('size-4 transition-transform motion-reduce:transition-none', expanded && 'rotate-180')} />
            </span>
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="outline" size="icon" className="border-border/70 dark:border-border/70" />}
              aria-label={`${provider.label} ${t('settings.providers.actions')}`}
            >
              <DotsThree aria-hidden="true" weight="bold" className="size-5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-32">
              <DropdownMenuItem onClick={() => setConfigOpen(true)}>
                {t('settings.providers.configure')}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-destructive focus:text-destructive focus:**:text-destructive"
                onClick={() => setDeleteOpen(true)}
              >
                {t('common.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {expanded && (
          <div id={bodyId} className="mx-1 mb-3 rounded-lg bg-fill-subtle px-3 sm:mr-2 sm:ml-14">
            <div className="flex min-h-10 items-center justify-end">
              <ModelCatalogRefresh
                providerId={provider.id}
                protocol={provider.protocol}
                baseUrl={baseUrl}
                apiKey={local.keyDirty ? local.apiKey.trim() || null : null}
                disabled={!validCustomBaseUrl(baseUrl) || !local.added}
                onLoaded={(models) => setCatalog({ baseUrl, models })}
              />
            </div>
            <div className="max-h-96 overflow-y-auto">
              <SupplierModelTable
                label={provider.label}
                rows={rows}
                onCheckedChange={toggleModel}
                showModule={false}
                {...(isDefaultProvider && local.model ? { defaultModelId: local.model } : {})}
              />
            </div>
            <LanguageModelAdder local={local} onChange={(patch) => onChange(connection, patch)} />
          </div>
        )}
      </div>
      <LanguageProviderConfigDialog
        connection={connection}
        open={configOpen}
        onOpenChange={setConfigOpen}
        onChange={onChange}
        saveFeedback={saveFeedback}
      />
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings.providers.removeTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.providers.removeDescription', { label: provider.label })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => {
              setDeleteOpen(false)
              onRemove()
            }}>
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function AddMediaProviderDialog({ suppliers, available, onAdd, libtvControl }: {
  suppliers: MediaSupplierGroup[]
  available: MediaSupplierGroup[]
  onAdd: (supplierId: string, updates: MediaProviderUpdate[]) => void
  libtvControl: ReactNode
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<'connection' | 'models'>('connection')
  const [supplierId, setSupplierId] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const [credential, setCredential] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const supplier = suppliers.find(({ id }) => id === supplierId)
  const choices = supplier ? supplierModelRows(supplier) : []
  const isLibTV = supplier?.id === 'libtv'
  const connectionReady = isLibTV
    ? isCanvasUuid(endpoint.trim()) && supplier.connections.some(({ provider }) => hasLibTVConnection(provider))
    : endpoint.trim() && credential.trim()

  function reset() {
    setStep('connection')
    setSupplierId('')
    setEndpoint('')
    setCredential('')
    setSelected(new Set())
  }

  function chooseSupplier(id: string) {
    const next = suppliers.find((supplierOption) => supplierOption.id === id)
    if (!next) return
    const first = next.connections[0]!
    setSupplierId(id)
    setEndpoint(id === 'libtv'
      ? first.local.projectId ?? ''
      : first.local.baseUrl || first.provider.baseUrl || first.provider.defaultBaseUrl || '')
    setCredential('')
    setSelected(new Set())
  }

  function add() {
    if (!supplier) return
    const updates = supplier.connections.map((connection): MediaProviderUpdate => {
      const all = choices.filter((row) => row.connection === connection)
      const chosen = all.filter(({ key }) => selected.has(key))
      const preferred = chosen.some(({ model }) => model.id === connection.local.model)
        ? connection.local.model
        : chosen[0]?.model.id ?? connection.local.model
      return {
        connection,
        patch: {
          added: true,
          enabled: true,
          ...(!isLibTV ? { apiKey: credential, keyDirty: true, keyMasked: false } : {}),
          ...(isLibTV ? { projectId: endpoint.trim() } : { baseUrl: endpoint.trim() }),
          model: preferred,
          disabledModels: all.filter(({ key }) => !selected.has(key)).map(({ model }) => model.id),
        },
      }
    })
    if (updates.length === 0) return
    setOpen(false)
    reset()
    onAdd(supplier.id, updates)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => {
      setOpen(next)
      if (!next) reset()
    }}>
      <DialogTrigger render={<Button variant="accent" />} disabled={available.length === 0}>
        <Plus aria-hidden="true" />
        {t('settings.models.addMediaProvider')}
      </DialogTrigger>
      <ProviderDialogContent>
        <header className="shrink-0 space-y-2 border-b border-border/60 px-5 py-4 sm:px-6">
          <DialogTitle className="text-base font-semibold">{t('settings.providers.addTitle')}</DialogTitle>
          <ol className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" aria-label={t('settings.providers.addTitle')}>
            <li aria-current={step === 'connection' ? 'step' : undefined} className="group/step flex items-center gap-1.5 aria-[current=step]:font-medium aria-[current=step]:text-foreground">
              <span aria-hidden="true" className="grid size-5 place-items-center rounded-full border border-border group-aria-[current=step]/step:border-transparent group-aria-[current=step]/step:bg-primary group-aria-[current=step]/step:text-primary-foreground">1</span>
              {t('settings.providers.configureConnection')}
            </li>
            <li aria-current={step === 'models' ? 'step' : undefined} className="group/step flex items-center gap-1.5 before:mr-0.5 before:block before:h-px before:w-3 before:bg-border aria-[current=step]:font-medium aria-[current=step]:text-foreground">
              <span aria-hidden="true" className="grid size-5 place-items-center rounded-full border border-border group-aria-[current=step]/step:border-transparent group-aria-[current=step]/step:bg-primary group-aria-[current=step]/step:text-primary-foreground">2</span>
              {t('settings.providers.selectModels')}
            </li>
          </ol>
        </header>
        {step === 'connection' ? (
          <>
            <div className="min-h-0 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
              <label className={fieldClass}>
                {t('settings.providers.supplier')}
                <Select value={supplierId || null} onValueChange={(value) => { if (value) chooseSupplier(value) }}>
                  <SelectTrigger aria-label={t('settings.providers.supplier')} className="w-full">
                    <span className="min-w-0 flex-1 truncate text-left">
                      {supplier?.label ?? t('settings.providers.available')}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    {suppliers.filter((option) => option.id === supplierId || available.includes(option)).map((supplierOption) => (
                      <SelectItem key={supplierOption.id} value={supplierOption.id}>{supplierOption.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              {supplier && (
                <>
                  <label className={fieldClass}>
                    {isLibTV ? 'LibTV Canvas UUID' : 'Base URL'}
                    <Input
                      aria-label={isLibTV ? 'LibTV Canvas UUID' : 'Base URL'}
                      value={endpoint}
                      onChange={(event) => setEndpoint(event.target.value)}
                    />
                  </label>
                  {isLibTV ? libtvControl : <label className={fieldClass}>
                    API Key
                    <SecretInput
                      label={supplier.label}
                      value={credential}
                      onValueChange={setCredential}
                    />
                    {supplier.id === 'higgsfield' && <span className={hintClass}>{t('settings.fields.higgsfieldKeyHint')}</span>}
                  </label>}
                </>
              )}
            </div>
            <footer className="flex shrink-0 justify-end gap-2 border-t border-border/60 bg-fill-subtle px-5 py-3 sm:px-6">
              <DialogClose size="sm">{t('common.cancel')}</DialogClose>
              <Button size="sm" disabled={!supplier || !connectionReady} onClick={() => setStep('models')}>
                {t('settings.providers.next')}
              </Button>
            </footer>
          </>
        ) : supplier ? (
          <>
            <div className="min-h-0 space-y-3 overflow-y-auto px-5 py-4 sm:px-6">
              <div className="flex items-center gap-2.5">
                <ProviderMark id={supplier.id} />
                <strong className="min-w-0 flex-1 text-sm">{supplier.label}</strong>
                <span role="status" className="text-xs text-muted-foreground">
                  {t('settings.providers.selectedModels', { count: selected.size })}
                </span>
              </div>
              <p className={hintClass}>{t('settings.providers.selectModelsHint')}</p>
              <SupplierModelTable label={supplier.label}
                rows={choices.map((row) => ({ ...row, checked: selected.has(row.key) }))}
                onCheckedChange={({ key }, checked) => setSelected((current) => {
                  const next = new Set(current)
                  if (checked) next.add(key)
                  else next.delete(key)
                  return next
                })}
              />
            </div>
            <footer className="flex shrink-0 justify-end gap-2 border-t border-border/60 bg-fill-subtle px-5 py-3 sm:px-6">
              <Button size="sm" variant="ghost" className="mr-auto" onClick={() => setStep('connection')}>{t('settings.providers.back')}</Button>
              <Button size="sm" disabled={!connectionReady || selected.size === 0} onClick={add}>{t('settings.providers.add')}</Button>
            </footer>
          </>
        ) : null}
      </ProviderDialogContent>
    </Dialog>
  )
}

export function ProviderSettingsPanel({ view, draft, onChange, saveFeedback, libtvAuthorization }: {
  view: ProviderSettingsResponse
  draft: Draft
  onChange: (update: (draft: Draft) => Draft) => void
  saveFeedback: ReactNode
  libtvAuthorization: ReturnType<typeof useLibTVAuthorization>
}) {
  const { t } = useTranslation()
  const publishId = useId()
  const languageId = useId()
  const languageSuppliersId = useId()
  const languageDefaultsId = useId()
  const mediaId = useId()
  const mediaSuppliersId = useId()
  const mediaDefaultsId = useId()
  const [recentlyAddedLanguage, setRecentlyAddedLanguage] = useState('')
  const [recentlyAddedSupplier, setRecentlyAddedSupplier] = useState('')
  const providersLabel = t('settings.providers.list')
  const connections = (moduleKey: ProviderModuleKey): ProviderConnection[] =>
    view.modules[moduleKey].providers.flatMap((provider) => {
      const local = draft[moduleKey].providers[provider.id]
      return local ? [{ moduleKey, local, provider: local.custom ? { ...provider, label: local.custom.label.trim() } : provider }] : []
    })
  const language = connections('agentLlm')
  const knownIds = new Set(language.map(({ provider }) => provider.id))
  for (const [id, local] of Object.entries(draft.agentLlm.providers)) {
    if (local.custom && local.added && !knownIds.has(id)) {
      language.push({
        moduleKey: 'agentLlm', local,
        provider: customProviderView(id, local.custom.protocol, local.custom.label.trim(), local),
      })
    }
  }
  const media = MEDIA_MODULES.flatMap(connections)
  const libtv = media.find(({ provider }) => provider.id === 'libtv')?.provider
  const libtvControl = libtv && (
    <LibTVAuthorization
      connection={libtvAuthorization}
      connected={libtv.oauthConnected === true}
      managed={libtv.authMode === 'token' && libtv.keySource === 'env'}
    />
  )
  const listed = ({ provider, local }: ProviderConnection) => provider.added || local.added
  const available = (connection: ProviderConnection) => !listed(connection)
  const supplierFor = (provider: ProviderSettingsView) => {
    const id = provider.supplier?.id ?? supplierIds[provider.id] ?? provider.id
    const labels: Record<string, string> = { volcengine: t('settings.models.volcengine'), google: 'Google', kling: 'Kling', minimax: 'MiniMax' }
    return { id, label: labels[id] ?? provider.supplier?.label ?? provider.label }
  }
  const mediaCatalog = mediaSupplierGroups(media, supplierFor)
  const mediaSuppliers = mediaCatalog.filter(({ connections }) => connections.some(listed))
  const availableMediaSuppliers = mediaCatalog.filter(({ connections }) => connections.every(available))
  const imageGroups = groupModels(media.filter(({ moduleKey }) => moduleKey === 'imageGen'), supplierFor)

  const updateProvider = ({ moduleKey, provider }: ProviderConnection, patch: Partial<DraftProvider>) => onChange((current) => ({
    ...current,
    [moduleKey]: {
      ...current[moduleKey],
      providers: {
        ...current[moduleKey].providers,
        [provider.id]: { ...current[moduleKey].providers[provider.id], ...patch },
      },
    },
  }))
  const addProvider = (connection: ProviderConnection) => {
    setRecentlyAddedLanguage(connection.provider.id)
    updateProvider(connection, { ...connection.local, added: true })
  }
  const updateMediaProviders = (updates: MediaProviderUpdate[]) => {
    onChange((current) => {
      let next = current
      for (const { connection, patch } of updates) {
        next = {
          ...next,
          [connection.moduleKey]: {
            ...next[connection.moduleKey],
            providers: {
              ...next[connection.moduleKey].providers,
              [connection.provider.id]: {
                ...next[connection.moduleKey].providers[connection.provider.id]!,
                ...patch,
              },
            },
          },
        }
      }
      return next
    })
  }
  const addMediaSupplier = (supplierId: string, updates: MediaProviderUpdate[]) => {
    setRecentlyAddedSupplier(supplierId)
    updateMediaProviders(updates)
  }
  const chooseDefault = (moduleKey: ProviderModuleKey, selection: ModelSelection | null) => {
    if (!selection) return
    const { provider, model } = selection
    onChange((current) => {
      const nextModule = {
        ...current[moduleKey],
        defaultProvider: provider,
        providers: { ...current[moduleKey].providers, [provider]: { ...current[moduleKey].providers[provider]!, model } },
      }
      if (moduleKey === 'imageGen') {
        nextModule.modelDefaults = { ...current.imageGen.modelDefaults, generation: selection }
      }
      return { ...current, [moduleKey]: nextModule }
    })
  }
  return (
    <div className="space-y-8">
      <section aria-labelledby={languageId} className="space-y-4">
        <header className="space-y-1">
          <h3 id={languageId} className="text-base font-semibold">{t('settings.models.language')}</h3>
          <p className={hintClass}>{t('settings.models.languageHint')}</p>
        </header>
        <section aria-labelledby={languageSuppliersId} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4 id={languageSuppliersId} className="text-sm font-semibold">{providersLabel}</h4>
            <AddProviderDialog providers={language.filter(available)} allowCustom onAdd={addProvider} />
          </div>
          {language.some(listed) ? (
            <div className="divide-y divide-border/60 border-y border-border/60">
              {language.filter(listed).map((connection, index) => (
                <LanguageProviderCard
                  key={connection.provider.id}
                  connection={connection}
                  defaultExpanded={index === 0 || connection.provider.id === recentlyAddedLanguage}
                  isDefaultProvider={draft.agentLlm.defaultProvider === connection.provider.id &&
                    Boolean(connection.local.model) && connection.local.enabled &&
                    !connection.local.disabledModels.includes(connection.local.model)}
                  onChange={updateProvider}
                  onRemove={() => updateProvider(connection, { added: false })}
                  onClearDefault={() => onChange((current) => ({
                    ...current,
                    agentLlm: { ...current.agentLlm, defaultProvider: '' },
                  }))}
                  saveFeedback={saveFeedback}
                />
              ))}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed px-4 py-4 text-sm text-muted-foreground">
              {t('settings.providers.empty')}
            </p>
          )}
        </section>
        <section aria-labelledby={languageDefaultsId} className="space-y-2 pt-2">
          <h4 id={languageDefaultsId} className="text-sm font-semibold">{t('settings.models.languageDefaults')}</h4>
          <div className="divide-y divide-border/60 border-y border-border/60">
            <PreferenceRow
              label={t('settings.models.defaultLanguage')}
              description={t('settings.models.defaultLanguageHint')}
            >
              <DefaultModelPicker label={t('settings.models.defaultLanguage')} groups={groupModels(language, (provider) => provider)}
                selection={modelSelection(draft.agentLlm)} onChange={(selection) => chooseDefault('agentLlm', selection)} hideLabel />
            </PreferenceRow>
          </div>
        </section>
      </section>
      <section aria-labelledby={mediaId} className="space-y-4 border-t border-border/60 pt-6">
        <header className="space-y-1">
          <h3 id={mediaId} className="text-base font-semibold">{t('settings.models.media')}</h3>
          <p className={hintClass}>{t('settings.models.mediaHint')}</p>
        </header>
        <section aria-labelledby={mediaSuppliersId} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4 id={mediaSuppliersId} className="text-sm font-semibold">{providersLabel}</h4>
            <AddMediaProviderDialog suppliers={mediaCatalog} available={availableMediaSuppliers} onAdd={addMediaSupplier} libtvControl={libtvControl} />
          </div>
          {mediaSuppliers.length ? (
            <div className="divide-y divide-border/60 border-y border-border/60">
              {mediaSuppliers.map((supplier, index) => (
                <MediaSupplierCard
                  key={supplier.id}
                  supplier={supplier}
                  defaultExpanded={index === 0 || supplier.id === recentlyAddedSupplier}
                  onChange={updateProvider}
                  onRemove={() => updateMediaProviders(
                    supplier.connections.map((connection) => ({ connection, patch: { added: false } })),
                  )}
                  saveFeedback={saveFeedback}
                  libtvControl={libtvControl}
                />
              ))}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed px-4 py-4 text-sm text-muted-foreground">{t('settings.providers.empty')}</p>
          )}
        </section>
        <section aria-labelledby={mediaDefaultsId} className="space-y-2 pt-2">
          <h4 id={mediaDefaultsId} className="text-sm font-semibold">{t('settings.models.mediaDefaults')}</h4>
          <div className="divide-y divide-border/60 border-y border-border/60">
            <PreferenceRow
              label={t('settings.models.defaultImageGeneration')}
              description={t('settings.models.defaultImageGenerationHint')}
            >
              <DefaultModelPicker label={t('settings.models.defaultImageGeneration')} groups={imageGroups}
                selection={draft.imageGen.modelDefaults?.generation ?? modelSelection(draft.imageGen)}
                onChange={(selection) => chooseDefault('imageGen', selection)} hideLabel />
            </PreferenceRow>
            <PreferenceRow
              label={t('settings.models.defaultImageEdit')}
              description={t('settings.models.defaultImageEditHint')}
            >
              <DefaultModelPicker label={t('settings.models.defaultImageEdit')} groups={imageGroups} inherit
                selection={draft.imageGen.modelDefaults?.edit ?? null}
                onChange={(selection) => onChange((current) => ({
                  ...current,
                  imageGen: { ...current.imageGen, modelDefaults: { ...current.imageGen.modelDefaults, edit: selection } },
                }))} hideLabel />
            </PreferenceRow>
          </div>
        </section>
        <div className="grid gap-3 border-t border-border/60 pt-4 sm:grid-cols-2">
          {MEDIA_MODULES.map((moduleKey) => (
            <label className={fieldClass} key={moduleKey}>
              {t('settings.fields.publicBaseUrl')} · {t(`settings.modules.${moduleKey}.label`)}
              <Input
                value={draft[moduleKey].publicBaseUrl}
                placeholder={view.modules[moduleKey].publicBaseUrl ?? 'https://your-domain.example'}
                className="bg-card"
                onChange={(event) => {
                  const publicBaseUrl = event.target.value
                  onChange((current) => ({ ...current, [moduleKey]: { ...current[moduleKey], publicBaseUrl } }))
                }}
              />
            </label>
          ))}
          <p className={cn(hintClass, 'sm:col-span-2')}>{t('settings.fields.publicBaseUrlHint')}</p>
        </div>
        {view.modules.videoGen.higgsfieldUploads !== undefined && (
          <div className="flex items-start gap-3 rounded-lg border border-border/70 bg-card p-3.5">
            <span className="min-w-0 flex-1 space-y-1">
              <span id={`${publishId}-label`} className="block text-sm font-medium">{t('settings.fields.higgsfieldUploads')}</span>
              <span id={`${publishId}-hint`} className={hintClass}>{t('settings.fields.higgsfieldUploadsHint')}</span>
            </span>
            <Switch
              aria-labelledby={`${publishId}-label`}
              aria-describedby={`${publishId}-hint`}
              checked={draft.videoGen.higgsfieldUploads ?? false}
              onCheckedChange={(higgsfieldUploads) => onChange((current) => ({
                ...current, videoGen: { ...current.videoGen, higgsfieldUploads },
              }))}
            />
          </div>
        )}
      </section>
    </div>
  )
}
