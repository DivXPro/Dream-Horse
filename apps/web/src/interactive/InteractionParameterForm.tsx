import { useId, useState } from 'react'
import type { FilmPluginValue } from '@dreamloom/wrangler'
import {
  interactionParameterPointer,
  validateInteractionConfig,
  type InteractionComponentDefinition,
  type InteractionParameterObjectSchema,
  type InteractionParameterSchema,
  type InteractionParameterUiField,
  type InteractionParameterUiSchema,
  type InteractionParameterValue,
} from '@dreamloom/wrangler-player'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useTranslation } from '@/i18n'
import { cn } from '@/lib/utils'

type Config = Record<string, FilmPluginValue>
type Field = {
  path: readonly string[]
  pointer: string
  schema: InteractionParameterSchema
  ui: InteractionParameterUiField | undefined
  label: string
  group: string | undefined
  required: boolean
  value: FilmPluginValue | undefined
}

export type InteractionParameterFormProps = {
  definition: InteractionComponentDefinition
  value: Config
  onChange: (value: Config) => void
  rows?: boolean | undefined
}

function asConfig(value: FilmPluginValue | undefined): Config | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined
}

function ownValue(value: Config | undefined, key: string): FilmPluginValue | undefined {
  return value && Object.hasOwn(value, key) ? value[key] : undefined
}

function changeValue(config: Config, path: readonly string[], value: FilmPluginValue | undefined): Config {
  const [key, ...remaining] = path
  if (key === undefined) return config
  if (remaining.length) {
    const child = asConfig(ownValue(config, key)) ?? {}
    return { ...config, [key]: changeValue(child, remaining, value) }
  }
  if (value !== undefined) return { ...config, [key]: value }
  const next = { ...config }
  delete next[key]
  return next
}

function collectFields(
  schema: InteractionParameterObjectSchema, uiSchema: InteractionParameterUiSchema, value: Config | undefined,
  fields: Field[], parentPath: readonly string[] = [], parentGroup?: string,
) {
  const siblings = Object.entries(schema.properties).map(([key, property]) => {
    const path = [...parentPath, key]
    const pointer = interactionParameterPointer(path)
    const ui = uiSchema.fields?.[pointer]
    return {
      path, pointer, schema: property, ui, label: ui?.label ?? (key || pointer),
      group: ui?.group ?? parentGroup, required: schema.required?.includes(key) ?? false,
      value: ownValue(value, key),
    }
  })
  const siblingValues = new Map(siblings.map(({ pointer, value }) => [pointer, value]))
  for (const field of siblings) {
    const condition = field.ui?.visibleWhen
    if (condition && siblingValues.get(condition.field) !== condition.equals) continue
    fields.push(field)
    if (field.schema.type === 'object') {
      collectFields(field.schema, uiSchema, asConfig(field.value), fields, field.path, field.group)
    }
  }
}

function displayValue(value: FilmPluginValue | undefined): string {
  if (value === undefined) return ''
  if (value !== null && typeof value === 'object') return ''
  return String(value)
}

type ControlProps = {
  id: string
  'aria-labelledby': string
  'aria-describedby': string | undefined
  'aria-invalid': true | undefined
}

function NumberField({ value, controls, required, onChange }: {
  value: FilmPluginValue | undefined
  controls: ControlProps
  required: boolean
  onChange: (value: string | number) => void
}) {
  const [edit, setEdit] = useState<{ text: string; value: string | number }>()
  return <Input
    {...controls}
    aria-required={required || undefined}
    inputMode="decimal"
    value={edit && Object.is(edit.value, value) ? edit.text : displayValue(value)}
    onBlur={() => setEdit(undefined)}
    onChange={(event) => {
      const text = event.currentTarget.value
      const number = Number(text)
      const next = Number.isFinite(number) && /^[+-]?(?:\d+|\d*\.\d+)(?:[eE][+-]?\d+)?$/.test(text)
        ? number : text
      setEdit({ text, value: next })
      onChange(next)
    }}
  />
}

function ParameterControl({ field, controls, onChange }: {
  field: Field
  controls: ControlProps
  onChange: (value: FilmPluginValue) => void
}) {
  const { schema, ui, value, required } = field
  if (schema.type === 'object') return null
  const widget = ui?.widget ?? (schema.enum ? 'select'
    : schema.type === 'boolean' ? 'switch' : schema.type === 'string' ? 'text' : 'number')
  if (widget === 'select') {
    const options: readonly InteractionParameterValue[] = schema.enum ?? []
    const index = options.findIndex((option) => option === value)
    return (
      <Select value={index === -1 ? null : String(index)} onValueChange={(selected) => {
        const option = selected === null ? undefined : options[Number(selected)]
        if (option !== undefined) onChange(option)
      }}>
        <SelectTrigger {...controls} aria-required={required || undefined} className="w-full min-w-0">
          <SelectValue>{displayValue(value) || (value === '' ? '""' : undefined)}</SelectValue>
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} align="start">
          {options.map((option, optionIndex) => (
            <SelectItem key={optionIndex} value={String(optionIndex)}>{String(option) || '""'}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }
  if (widget === 'switch') return <Switch {...controls} checked={value === true} onCheckedChange={onChange} />
  if (widget === 'number') return <NumberField value={value} controls={controls} required={required} onChange={onChange} />
  const props = { ...controls, value: displayValue(value), 'aria-required': required || undefined }
  return widget === 'textarea'
    ? <Textarea {...props} onChange={(event) => onChange(event.currentTarget.value)} />
    : <Input {...props} onChange={(event) => onChange(event.currentTarget.value)} />
}

function ParameterField({ field, issue, clearLabel, onChange, rows }: {
  field: Field
  issue: string | undefined
  clearLabel: string
  onChange: (value: FilmPluginValue | undefined) => void
  rows?: boolean | undefined
}) {
  const id = useId()
  const labelId = `${id}-label`
  const errorId = `${id}-error`
  const helpId = `${id}-help`
  const { schema, label, ui, required, value } = field
  const object = schema.type === 'object'
  const inline = rows && !object
  if (object && required && !ui?.label && !ui?.help && !issue) return null
  return (
    <div className={cn('grid min-w-0 gap-1', inline && 'grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] items-start gap-x-2')}>
      <div className={cn('flex min-h-5 min-w-0 flex-wrap items-center justify-between gap-2 text-xs font-medium',
        inline && 'py-1.5 text-[13px] font-normal')}>
        {object ? <span id={labelId}>{label}</span> : <label id={labelId} htmlFor={id}>{label}</label>}
        {!required && value !== undefined && (
          <Button id={`${id}-clear`} aria-labelledby={`${id}-clear ${labelId}`} type="button"
            variant="ghost" size="xs" onClick={() => onChange(undefined)}>{clearLabel}</Button>
        )}
      </div>
      <ParameterControl field={field} controls={{
        id,
        'aria-labelledby': labelId,
        'aria-describedby': [ui?.help ? helpId : '', issue ? errorId : ''].filter(Boolean).join(' ') || undefined,
        'aria-invalid': issue ? true : undefined,
      }} onChange={onChange} />
      {ui?.help && <p id={helpId} className={cn('text-xs text-muted-foreground', inline && 'col-start-2')}>{ui.help}</p>}
      {issue && <p id={errorId} className={cn('text-xs text-destructive', inline && 'col-start-2')} role="alert">{issue}</p>}
    </div>
  )
}

export function InteractionParameterForm({ definition, value, onChange, rows }: InteractionParameterFormProps) {
  const { t } = useTranslation()
  const { paramsSchema, uiSchema } = definition.authoring
  const issues = validateInteractionConfig(definition, value)
  const fieldIssues = new Map(issues.map(({ path, message }) => [path, message]))
  const fields: Field[] = []
  const config = asConfig(value)
  collectFields(paramsSchema, uiSchema, config, fields)
  const order = new Map(uiSchema.order?.map((pointer, index) => [pointer, index]))
  fields.sort((left, right) => (order.get(left.pointer) ?? order.size) - (order.get(right.pointer) ?? order.size))
  const visible = new Set(fields.map(({ pointer }) => pointer))
  const remainingIssues = issues.filter(({ path }) => !visible.has(path))
  const versionKey = `${definition.id}@${definition.version}`
  const renderField = (field: Field) => (
    <ParameterField key={`${versionKey}${field.pointer}`} field={field} issue={fieldIssues.get(field.pointer)}
      clearLabel={t('common.clear')} rows={rows} onChange={(next) => onChange(changeValue(config ?? {}, field.path, next))} />
  )

  return (
    <div className="grid min-w-0 gap-3">
      {uiSchema.groups?.map(({ id, label }) => {
        const members = fields.filter(({ group }) => group === id)
        if (!members.length) return null
        return (
          <fieldset key={id} className="grid min-w-0 gap-2 rounded-lg border px-3 py-2">
            <legend className="px-1 text-xs font-medium">{label}</legend>
            {members.map(renderField)}
          </fieldset>
        )
      })}
      {fields.filter(({ group }) => group === undefined).map(renderField)}
      {remainingIssues.length > 0 && (
        <ul className="grid gap-1 text-xs text-destructive" role="alert">
          {remainingIssues.map(({ path, message }) => (
            <li key={path}>{path && <code className="wrap-anywhere">{path}</code>} {message}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
