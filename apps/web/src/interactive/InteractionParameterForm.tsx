import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { FilmPluginValue } from '@dreamloom/wrangler'
import {
  interactionParameterPointer,
  validateInteractionConfig,
  type InteractionComponentDefinition,
  type InteractionConfigIssue,
  type InteractionParameterScalarSchema,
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
export type SchemaFormObject = {
  type: 'object'
  properties: Readonly<Record<string, SchemaFormField>>
  required?: readonly string[]
}
type SchemaFormArray = {
  type: 'array'
  items: SchemaFormObject
  minItems?: number
  maxItems?: number
}
type SchemaFormField = SchemaFormObject | SchemaFormArray | InteractionParameterScalarSchema
type SchemaFormUiField = InteractionParameterUiField & {
  control?: string
  commitOnBlur?: boolean
  hidden?: boolean
  list?: {
    addLabel: string
    removeLabel: string
    itemLabel: string
    itemKey: string
    itemUiSchema: SchemaFormUi
  }
}
export type SchemaFormUi = Omit<InteractionParameterUiSchema, 'fields'> & {
  fields?: Readonly<Record<string, SchemaFormUiField>>
}

type Field = {
  path: readonly string[]
  pointer: string
  schema: SchemaFormField
  ui: SchemaFormUiField | undefined
  label: string
  group: string | undefined
  required: boolean
  value: FilmPluginValue | undefined
  parent: Config | undefined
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

function valueAt(config: Config, path: readonly string[]): FilmPluginValue | undefined {
  let value: FilmPluginValue | undefined = config
  for (const key of path) value = ownValue(asConfig(value), key)
  return value
}

function collectFields(
  schema: SchemaFormObject, uiSchema: SchemaFormUi, value: Config | undefined,
  fields: Field[], parentPath: readonly string[] = [], parentGroup?: string, itemNumber?: number,
) {
  const siblings = Object.entries(schema.properties).map(([key, property]) => {
    const path = [...parentPath, key]
    const pointer = interactionParameterPointer(path)
    const ui = uiSchema.fields?.[pointer]
    return {
      path, pointer, schema: property, ui, label: numberedLabel(ui?.label ?? (key || pointer), itemNumber),
      group: ui?.group ?? parentGroup, required: schema.required?.includes(key) ?? false,
      value: ownValue(value, key), parent: value,
    }
  })
  const siblingValues = new Map(siblings.map(({ pointer, value }) => [pointer, value]))
  for (const field of siblings) {
    if (field.ui?.hidden) continue
    const condition = field.ui?.visibleWhen
    if (condition && siblingValues.get(condition.field) !== condition.equals) continue
    fields.push(field)
    if (field.schema.type === 'object' && !field.ui?.control) {
      collectFields(field.schema, uiSchema, asConfig(field.value), fields, field.path, field.group, itemNumber)
    }
  }
}

function numberedLabel(label: string, itemNumber: number | undefined): string {
  return itemNumber === undefined ? label : label.replaceAll('{index}', String(itemNumber))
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

export type SchemaFormControlProps = {
  value: FilmPluginValue | undefined
  parent: Config | undefined
  controls: ControlProps
  onChange: (value: FilmPluginValue | undefined) => void
}

type SchemaFormProps = {
  schema: SchemaFormObject
  uiSchema: SchemaFormUi
  value: Config
  onChange: (value: Config) => void
  rows?: boolean | undefined
  issues?: readonly InteractionConfigIssue[] | undefined
  controls?: Readonly<Record<string, (props: SchemaFormControlProps) => ReactNode>> | undefined
  createItem?: ((pointer: string, index: number) => Config) | undefined
}
type UpdateConfig = (edit: (config: Config) => Config) => void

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
  onChange: (value: FilmPluginValue | undefined) => void
}) {
  const { schema, ui, value, required } = field
  if (schema.type === 'object' || schema.type === 'array') return null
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
  if (ui?.commitOnBlur && widget === 'text' && schema.type === 'string') return <Input
    key={displayValue(value)}
    {...controls}
    aria-required={required || undefined}
    defaultValue={displayValue(value)}
    onBlur={(event) => {
      const next = event.currentTarget.value.trim()
      if ([...next].length < (schema.minLength ?? 0)) {
        event.currentTarget.value = displayValue(value)
      } else if (next !== displayValue(value)) {
        onChange(next)
      } else {
        event.currentTarget.value = next
      }
    }}
    onKeyDown={(event) => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
    }}
  />
  const props = { ...controls, value: displayValue(value), 'aria-required': required || undefined }
  return widget === 'textarea'
    ? <Textarea {...props} onChange={(event) => onChange(event.currentTarget.value)} />
    : <Input {...props} onChange={(event) => onChange(event.currentTarget.value)} />
}

function ParameterField({ field, issue, clearLabel, onChange, rows, renderControl }: {
  field: Field
  issue: string | undefined
  clearLabel: string
  onChange: (value: FilmPluginValue | undefined) => void
  rows?: boolean | undefined
  renderControl?: ((props: SchemaFormControlProps) => ReactNode) | undefined
}) {
  const id = useId()
  const labelId = `${id}-label`
  const errorId = `${id}-error`
  const helpId = `${id}-help`
  const { schema, label, ui, required, value } = field
  const object = !renderControl && schema.type === 'object'
  const showLabel = !renderControl || ui?.label !== undefined
  const inline = rows && !object && showLabel
  if (object && required && !ui?.label && !ui?.help && !issue) return null
  const controls: ControlProps = {
    id,
    'aria-labelledby': labelId,
    'aria-describedby': [ui?.help ? helpId : '', issue ? errorId : ''].filter(Boolean).join(' ') || undefined,
    'aria-invalid': issue ? true : undefined,
  }
  return (
    <div className={cn('grid min-w-0 gap-1', inline && 'grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] items-start gap-x-2')}>
      {showLabel && <div className={cn('flex min-h-5 min-w-0 flex-wrap items-center justify-between gap-2 text-xs font-medium',
        inline && 'py-1.5 text-[13px] font-normal')}>
        {object ? <span id={labelId}>{label}</span> : <label id={labelId} htmlFor={id}>{label}</label>}
        {!renderControl && !required && value !== undefined && (
          <Button id={`${id}-clear`} aria-labelledby={`${id}-clear ${labelId}`} type="button"
            variant="ghost" size="xs" onClick={() => onChange(undefined)}>{clearLabel}</Button>
        )}
      </div>}
      {renderControl ? renderControl({ value, parent: field.parent, controls, onChange })
        : <ParameterControl field={field} controls={controls} onChange={onChange} />}
      {ui?.help && <p id={helpId} className={cn('text-xs text-muted-foreground', inline && 'col-start-2')}>{ui.help}</p>}
      {issue && <p id={errorId} className={cn('text-xs text-destructive', inline && 'col-start-2')} role="alert">{issue}</p>}
    </div>
  )
}

function SchemaFormList({ field, arraySchema, listUi, issues, onEdit, rows, controls, createItem }: {
  field: Field
  arraySchema: SchemaFormArray
  listUi: NonNullable<SchemaFormUiField['list']>
  issues: readonly InteractionConfigIssue[]
  onEdit: (edit: (items: FilmPluginValue[]) => FilmPluginValue[]) => void
} & Pick<SchemaFormProps, 'rows' | 'controls' | 'createItem'>) {
  const items = Array.isArray(field.value) ? field.value : []
  const canAdd = (count: number) => arraySchema.maxItems === undefined || count < arraySchema.maxItems
  const canRemove = (count: number) => count > (arraySchema.minItems ?? 0)
  return (
    <div className="grid min-w-0 gap-2">
      {field.ui?.label && <p className="text-xs font-medium">{field.label}</p>}
      {field.ui?.help && <p className="text-xs text-muted-foreground">{field.ui.help}</p>}
      {issues.filter(({ path }) => path === '').map(({ message }) => (
        <p key={message} className="text-xs text-destructive" role="alert">{message}</p>
      ))}
      {items.map((item, index) => {
        const value = asConfig(item) ?? {}
        const key = ownValue(value, listUi.itemKey)
        const stableKey = typeof key === 'string' || typeof key === 'number' ? key : undefined
        const matchesItem = (entry: FilmPluginValue, position: number) => stableKey === undefined
          ? position === index : ownValue(asConfig(entry), listUi.itemKey) === stableKey
        const itemPrefix = `/${index}`
        const itemIssues = issues.filter(({ path }) => path === itemPrefix || path.startsWith(`${itemPrefix}/`))
          .map(({ path, message }) => ({ path: path.slice(itemPrefix.length), message }))
        return (
          <fieldset key={stableKey ?? index}
            aria-label={numberedLabel(listUi.itemLabel, index + 1)} className="grid min-w-0 gap-2 rounded-lg border p-2">
            <SchemaFormFields schema={arraySchema.items} uiSchema={listUi.itemUiSchema} value={value}
              rows={rows} controls={controls} createItem={createItem} itemNumber={index + 1} issues={itemIssues}
              onEdit={(edit) => onEdit((current) => current.map((entry, position) =>
                matchesItem(entry, position) ? edit(asConfig(entry) ?? {}) : entry))} />
            <Button type="button" variant="ghost" size="xs" className="justify-self-end"
              disabled={!canRemove(items.length)}
              onClick={() => onEdit((current) => canRemove(current.length)
                ? current.filter((entry, position) => !matchesItem(entry, position)) : current)}>{listUi.removeLabel}</Button>
          </fieldset>
        )
      })}
      <Button type="button" variant="outline" size="xs" className="justify-self-start"
        disabled={!canAdd(items.length)}
        onClick={() => onEdit((current) => canAdd(current.length)
          ? [...current, createItem?.(field.pointer, current.length) ?? {}] : current)}>{listUi.addLabel}</Button>
    </div>
  )
}

function SchemaFormFields({
  schema, uiSchema, value, onEdit, rows, issues = [], controls, createItem, itemNumber,
}: Omit<SchemaFormProps, 'onChange'> & { onEdit: UpdateConfig; itemNumber?: number }) {
  const { t } = useTranslation()
  const fieldIssues = new Map(issues.map(({ path, message }) => [path, message]))
  const fields: Field[] = []
  const config = asConfig(value)
  collectFields(schema, uiSchema, config, fields, [], undefined, itemNumber)
  const order = new Map(uiSchema.order?.map((pointer, index) => [pointer, index]))
  fields.sort((left, right) => (order.get(left.pointer) ?? order.size) - (order.get(right.pointer) ?? order.size))
  const visible = new Set(fields.map(({ pointer }) => pointer))
  const lists = fields.filter(({ schema, ui }) => schema.type === 'array' && ui?.list && !ui.control)
  const remainingIssues = issues.filter(({ path }) =>
    !visible.has(path) && !lists.some(({ pointer }) => path.startsWith(`${pointer}/`)))
  const renderField = (field: Field) => {
    const update = (next: FilmPluginValue | undefined) => onEdit((current) => changeValue(current, field.path, next))
    const renderControl = field.ui?.control ? controls?.[field.ui.control] : undefined
    if (!renderControl && field.schema.type === 'array' && field.ui?.list) {
      const listIssues = issues.filter(({ path }) => path === field.pointer || path.startsWith(`${field.pointer}/`))
        .map(({ path, message }) => ({ path: path.slice(field.pointer.length), message }))
      return <SchemaFormList key={field.pointer} field={field} arraySchema={field.schema} listUi={field.ui.list}
        rows={rows} controls={controls} createItem={createItem} issues={listIssues} onEdit={(edit) => onEdit((current) => {
          const currentValue = valueAt(current, field.path)
          return changeValue(current, field.path, edit(Array.isArray(currentValue) ? currentValue : []))
        })} />
    }
    return <ParameterField key={field.pointer} field={field} issue={fieldIssues.get(field.pointer)} renderControl={renderControl}
      clearLabel={t('common.clear')} rows={rows} onChange={update} />
  }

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

export function InteractionSchemaForm({ value, onChange, ...props }: SchemaFormProps) {
  const latestValue = useRef(value)
  useLayoutEffect(() => { latestValue.current = value }, [value])
  return <SchemaFormFields {...props} value={value} onEdit={(edit) => {
    const next = edit(latestValue.current)
    latestValue.current = next
    onChange(next)
  }} />
}

export function InteractionParameterForm({ definition, value, onChange, rows }: InteractionParameterFormProps) {
  const { paramsSchema, uiSchema } = definition.authoring
  return <InteractionSchemaForm key={`${definition.id}@${definition.version}`} schema={paramsSchema} uiSchema={uiSchema}
    issues={validateInteractionConfig(definition, value)} value={value} onChange={onChange} rows={rows} />
}
