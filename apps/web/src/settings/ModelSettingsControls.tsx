import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslation } from '@/i18n/index.js'
import type { ModelSelection, ProviderModuleKey, ProviderSettingsView } from './api.js'
import { ModelLogo } from './ModelLogo.js'
import { providerModels, type DraftProvider } from './provider-draft.js'

type ModelGroup = { id: string; label: string; models: { label: string; selection: ModelSelection }[] }

const selectionValue = ({ provider, model }: ModelSelection) => JSON.stringify([provider, model])
const inheritValue = 'inherit'

export function DefaultModelPicker({ label, moduleKey, groups, selection, onChange, inherit, hideLabel = false }: {
  label: string
  moduleKey: ProviderModuleKey
  groups: ModelGroup[]
  selection?: ModelSelection | null
  onChange: (selection: ModelSelection | null) => void
  inherit?: boolean
  hideLabel?: boolean
}) {
  const { t } = useTranslation()
  const options = groups.flatMap(({ models }) => models)
  const current = selection && options.find((option) => selectionValue(option.selection) === selectionValue(selection))
  const supplier = current && groups.find(({ models }) => models.includes(current))
  const allowInherit = inherit && (options.length > 0 || Boolean(selection))
  const emptyLabel = t(inherit ? 'settings.models.inherit' : 'settings.fields.unselected')

  return (
    <div className="grid min-w-0 gap-1.5">
      {!hideLabel && <span className="text-xs font-medium text-muted-foreground">{label}</span>}
      <Select
        value={current ? selectionValue(current.selection) : inherit ? inheritValue : null}
        disabled={options.length === 0 && !allowInherit}
        onValueChange={(value) => {
          if (value === inheritValue) onChange(null)
          else {
            const chosen = options.find((option) => selectionValue(option.selection) === value)
            if (chosen) onChange(chosen.selection)
          }
        }}
      >
        <SelectTrigger aria-label={label} className="w-full min-w-0 bg-card">
          {current && <ModelLogo model={current.selection.model} label={current.label} moduleKey={moduleKey} />}
          <span className="min-w-0 flex-1 truncate text-left">
            {current ? `${supplier?.label} · ${current.label}` : emptyLabel}
          </span>
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false} className="max-w-(--available-width)">
          {allowInherit && <SelectItem value={inheritValue}>{emptyLabel}</SelectItem>}
          {groups.filter(({ models }) => models.length > 0).map((group) => (
            <SelectGroup key={group.id}>
              <SelectLabel>{group.label}</SelectLabel>
              {group.models.map(({ label: modelLabel, selection: option }) => (
                <SelectItem className="[&_[data-slot=select-item-text]]:min-w-0" key={selectionValue(option)} value={selectionValue(option)}>
                  <span className="flex min-w-0 items-center gap-2 whitespace-normal [overflow-wrap:anywhere]">
                    <ModelLogo model={option.model} label={modelLabel} moduleKey={moduleKey} />
                    <span className="min-w-0">{modelLabel}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function ProviderModelList({ provider, local, onChange, chooseDefault, heading }: {
  provider: ProviderSettingsView
  local: DraftProvider
  onChange: (patch: Partial<DraftProvider>) => void
  chooseDefault?: boolean
  heading?: ReactNode
}) {
  const { t } = useTranslation()
  const models = providerModels(provider, local)
  if (!models.length) return null
  return (
    <div className="space-y-2">
      {heading}
      <ul aria-label={t(chooseDefault ? 'settings.models.registered' : 'settings.fields.model')}
        className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/70">
        {models.map(({ id, label, enabled }) => (
          <li key={id} className="flex items-center gap-2 px-3 py-1.5">
            <ModelLogo model={id} label={label} moduleKey="agentLlm" />
            <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{label}</span>
            {chooseDefault && (enabled && local.model === id ? <Badge variant="secondary">{t('settings.provider.default')}</Badge> :
              <Button type="button" variant="ghost" size="sm" disabled={!enabled}
                aria-label={`${t('settings.fields.defaultModel')} · ${label}`}
                onClick={() => onChange({ model: id })}>
                {t('settings.fields.defaultModel')}
              </Button>)}
            <Switch
              aria-label={t('settings.provider.enable', { label })}
              checked={enabled}
              disabled={!local.added && !chooseDefault}
              onCheckedChange={(checked) => onChange({
                disabledModels: checked ? local.disabledModels.filter((disabled) => disabled !== id) : [...local.disabledModels, id],
              })}
            />
          </li>
        ))}
      </ul>
    </div>
  )
}
