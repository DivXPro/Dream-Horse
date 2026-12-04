import type { FilmInteractionTemplate, FilmPluginValue, NodeRef } from '@dreamloom/wrangler'

export type InteractionParameterValue = string | boolean | number

type ReadonlyJson = InteractionParameterValue | null | readonly ReadonlyJson[] | { readonly [key: string]: ReadonlyJson }
type DefaultValue = InteractionParameterValue | DefaultConfig
type DefaultConfig = { readonly [key: string]: DefaultValue }

type ParameterAnnotations<Value extends InteractionParameterValue> = {
  readonly enum?: readonly Value[]
  readonly default?: ReadonlyJson
}

export type InteractionParameterScalarSchema = (
  | ({ readonly type: 'string'; readonly minLength?: number; readonly maxLength?: number }
    & ParameterAnnotations<string>)
  | ({ readonly type: 'number' | 'integer'; readonly minimum?: number; readonly maximum?: number }
    & ParameterAnnotations<number>)
  | ({ readonly type: 'boolean' } & ParameterAnnotations<boolean>)
)

export type InteractionParameterObjectSchema = {
  readonly $schema?: 'https://json-schema.org/draft/2020-12/schema'
  readonly type: 'object'
  readonly properties: Readonly<Record<string, InteractionParameterSchema>>
  readonly required?: readonly string[]
  readonly additionalProperties: false
  readonly default?: ReadonlyJson
}

export type InteractionParameterSchema = InteractionParameterObjectSchema | InteractionParameterScalarSchema
export type InteractionParameterWidget = 'text' | 'textarea' | 'switch' | 'number' | 'select'

export type InteractionParameterUiField = {
  readonly label?: string
  readonly help?: string
  readonly group?: string
  readonly widget?: InteractionParameterWidget
  readonly visibleWhen?: Readonly<{ field: string; equals: InteractionParameterValue }>
}

export type InteractionParameterUiSchema = {
  readonly order?: readonly string[]
  readonly groups?: readonly Readonly<{ id: string; label: string }>[]
  readonly fields?: Readonly<Record<string, InteractionParameterUiField>>
}

export type InteractionChoiceSlot = {
  readonly id: string
  readonly label: string
  readonly followUp: 'required' | 'forbidden' | 'allowed'
}

export type InteractionAuthoring = {
  readonly schemaVersion: 1
  readonly name: string
  readonly thumbnailUrl?: string
  readonly templates: readonly FilmInteractionTemplate[]
  readonly paramsSchema: InteractionParameterObjectSchema
  readonly uiSchema: InteractionParameterUiSchema
  readonly defaultConfig: DefaultConfig
  readonly choiceSlots: readonly InteractionChoiceSlot[]
  readonly preview: Readonly<{
    manifestUrl: string
    startAt: Readonly<NodeRef>
    media: Readonly<Record<string, string>>
  }>
}

export type InteractionComponentDefinition = {
  readonly id: string
  readonly version: string
  readonly authoring: InteractionAuthoring
}

export type InteractionConfigIssue = { readonly path: string; readonly message: string }

const schemaDialect = 'https://json-schema.org/draft/2020-12/schema'
const templates: readonly FilmInteractionTemplate[] = ['choice', 'choice-with-follow-up', 'action', 'unlock', 'draw']

function pointerSegment(key: string): string {
  return `/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`
}

export function interactionParameterPointer(path: readonly string[]): string {
  return path.map(pointerSegment).join('')
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype === null) return true
  const constructor = Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value
  return typeof constructor === 'function'
    && Function.prototype.toString.call(constructor) === Function.prototype.toString.call(Object)
}

function ownField<Value>(record: Readonly<Record<string, Value>> | undefined, key: string): Value | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined
}

function invalid(path: string, message: string): never {
  throw new Error(`Invalid interaction authoring at ${path || '/'}: ${message}`)
}

function objectAt(value: unknown, path: string, keys?: readonly string[]): Record<string, unknown> {
  if (!isJsonObject(value)) invalid(path, 'Expected an object')
  if (keys) {
    for (const key of Object.keys(value)) {
      if (!keys.includes(key)) invalid(path + pointerSegment(key), 'Unsupported field')
    }
  }
  return value
}

function arrayAt(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) invalid(path, 'Expected an array')
  return value
}

function textAt(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(path, 'Expected nonempty text')
  return value
}

function matchesType(type: InteractionParameterScalarSchema['type'], value: unknown): value is InteractionParameterValue {
  if (type === 'boolean' || type === 'string') return typeof value === type
  return typeof value === 'number' && Number.isFinite(value) && (type === 'number' || Number.isInteger(value))
}

function checkBounds(
  schema: Record<string, unknown>, path: string, lower: string, upper: string,
  isValid: (value: number) => boolean,
) {
  const minimum = schema[lower]
  const maximum = schema[upper]
  if (minimum !== undefined && (typeof minimum !== 'number' || !isValid(minimum))) {
    invalid(`${path}/${lower}`, 'Invalid lower bound')
  }
  if (maximum !== undefined && (typeof maximum !== 'number' || !isValid(maximum))) {
    invalid(`${path}/${upper}`, 'Invalid upper bound')
  }
  if (typeof minimum === 'number' && typeof maximum === 'number' && minimum > maximum) {
    invalid(path, `${lower} must be at most ${upper}`)
  }
}

function parseSchema(input: unknown, path: string, root = false): InteractionParameterSchema {
  const schema = objectAt(input, path)
  const { type } = schema
  if (root && type !== 'object') invalid(`${path}/type`, 'Expected an object schema')
  if (type === 'object') {
    objectAt(schema, path, ['type', 'properties', 'required', 'additionalProperties', 'default', ...(root ? ['$schema'] : [])])
    if (schema.$schema !== undefined && schema.$schema !== schemaDialect) {
      invalid(`${path}/$schema`, 'Expected JSON Schema 2020-12')
    }
    if (schema.additionalProperties !== false) invalid(`${path}/additionalProperties`, 'Expected false')
    const properties = objectAt(schema.properties, `${path}/properties`)
    if (schema.required !== undefined) {
      const required = arrayAt(schema.required, `${path}/required`)
      if (new Set(required).size !== required.length
        || !required.every((key) => typeof key === 'string' && Object.hasOwn(properties, key))) {
        invalid(`${path}/required`, 'Expected distinct declared property names')
      }
    }
    for (const [key, child] of Object.entries(properties)) {
      parseSchema(child, `${path}/properties${pointerSegment(key)}`)
    }
    return schema as InteractionParameterObjectSchema
  }

  const keys = ['type', 'enum', 'default']
  if (type === 'string') {
    objectAt(schema, path, [...keys, 'minLength', 'maxLength'])
    checkBounds(schema, path, 'minLength', 'maxLength', (value) => Number.isInteger(value) && value >= 0)
  } else if (type === 'number' || type === 'integer') {
    objectAt(schema, path, [...keys, 'minimum', 'maximum'])
    checkBounds(schema, path, 'minimum', 'maximum', Number.isFinite)
  } else if (type === 'boolean') {
    objectAt(schema, path, keys)
  } else {
    invalid(`${path}/type`, 'Unsupported parameter type')
  }
  if (schema.enum !== undefined) {
    const options = arrayAt(schema.enum, `${path}/enum`)
    if (!options.length || new Set(options).size !== options.length
      || !options.every((option) => matchesType(type, option))) {
      invalid(`${path}/enum`, 'Expected distinct values of the declared type')
    }
  }
  return schema as InteractionParameterScalarSchema
}

function scalarIssue(schema: InteractionParameterScalarSchema, value: unknown): string | undefined {
  if (!matchesType(schema.type, value)) return `Expected ${schema.type === 'integer' ? 'an integer' : `a ${schema.type}`}.`
  if (schema.type === 'string' && typeof value === 'string') {
    const length = [...value].length
    if (schema.minLength !== undefined && length < schema.minLength) return `Minimum length is ${schema.minLength}.`
    if (schema.maxLength !== undefined && length > schema.maxLength) return `Maximum length is ${schema.maxLength}.`
  }
  if ((schema.type === 'number' || schema.type === 'integer') && typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) return `Minimum is ${schema.minimum}.`
    if (schema.maximum !== undefined && value > schema.maximum) return `Maximum is ${schema.maximum}.`
  }
  const options: readonly InteractionParameterValue[] | undefined = schema.enum
  if (options && !options.includes(value)) return 'Choose an allowed value.'
  return undefined
}

function collectIssues(schema: InteractionParameterSchema, value: unknown, path: string, issues: InteractionConfigIssue[]) {
  if (schema.type !== 'object') {
    const message = scalarIssue(schema, value)
    if (message) issues.push({ path, message })
    return
  }
  if (!isJsonObject(value)) {
    issues.push({ path, message: 'Expected an object.' })
    return
  }
  for (const key of schema.required ?? []) {
    if (!Object.hasOwn(value, key)) issues.push({ path: path + pointerSegment(key), message: 'Required field.' })
  }
  for (const [key, child] of Object.entries(value)) {
    const childPath = path + pointerSegment(key)
    const property = ownField(schema.properties, key)
    if (property) collectIssues(property, child, childPath, issues)
    else issues.push({ path: childPath, message: 'Unknown field.' })
  }
}

export function validateInteractionConfig(
  definition: InteractionComponentDefinition, value: unknown,
): readonly InteractionConfigIssue[] {
  const issues: InteractionConfigIssue[] = []
  collectIssues(definition.authoring.paramsSchema, value, '', issues)
  return issues
}

function acceptsValue(schema: InteractionParameterSchema, value: unknown): boolean {
  const issues: InteractionConfigIssue[] = []
  collectIssues(schema, value, '', issues)
  return issues.length === 0
}

function migrateValue(schema: InteractionParameterSchema, previous: unknown, fallback: DefaultValue | undefined):
  FilmPluginValue | undefined {
  if (schema.type !== 'object') return acceptsValue(schema, previous) ? previous as InteractionParameterValue : fallback
  const previousObject = isJsonObject(previous) ? previous : undefined
  const defaults = typeof fallback === 'object' ? fallback : undefined
  if (!previousObject && !defaults) return undefined
  const result = migrateObject(schema, previousObject, defaults)
  return defaults || acceptsValue(schema, result) ? result : undefined
}

function migrateObject(
  schema: InteractionParameterObjectSchema, previous: Record<string, unknown> | undefined,
  defaults: DefaultConfig | undefined,
): Record<string, FilmPluginValue> {
  const entries: [string, FilmPluginValue][] = []
  for (const [key, field] of Object.entries(schema.properties)) {
    const value = migrateValue(field, ownField(previous, key), ownField(defaults, key))
    if (value !== undefined) entries.push([key, value])
  }
  return Object.fromEntries(entries)
}

export function migrateInteractionConfig(
  definition: InteractionComponentDefinition, previous: unknown,
): Record<string, FilmPluginValue> {
  const { paramsSchema, defaultConfig } = definition.authoring
  return migrateObject(paramsSchema, isJsonObject(previous) ? previous : undefined, defaultConfig)
}

type ParameterField = { schema: InteractionParameterSchema; parent: string; required: boolean }

function collectFields(schema: InteractionParameterObjectSchema, parent: string, fields: Map<string, ParameterField>) {
  for (const [name, child] of Object.entries(schema.properties)) {
    const path = parent + pointerSegment(name)
    fields.set(path, { schema: child, parent, required: schema.required?.includes(name) ?? false })
    if (child.type === 'object') collectFields(child, path, fields)
  }
}

function isCompatibleWidget(schema: InteractionParameterSchema, widget: unknown): boolean {
  if (schema.type === 'object') return false
  if (widget === 'select') return schema.enum !== undefined
  if (schema.type === 'string') return widget === 'text' || widget === 'textarea'
  return schema.type === 'boolean' ? widget === 'switch' : widget === 'number'
}

function parseUiSchema(input: unknown, schema: InteractionParameterObjectSchema): InteractionParameterUiSchema {
  if (input === undefined) return {}
  const ui = objectAt(input, '/uiSchema', ['order', 'fields', 'groups'])
  const fields = new Map<string, ParameterField>()
  collectFields(schema, '', fields)
  if (ui.order !== undefined) {
    const order = arrayAt(ui.order, '/uiSchema/order')
    if (new Set(order).size !== order.length
      || !order.every((pointer) => typeof pointer === 'string' && fields.has(pointer))) {
      invalid('/uiSchema/order', 'Expected distinct parameter pointers')
    }
  }

  const groupIds = new Set<string>()
  if (ui.groups !== undefined) {
    arrayAt(ui.groups, '/uiSchema/groups').forEach((inputGroup, index) => {
      const path = `/uiSchema/groups/${index}`
      const group = objectAt(inputGroup, path, ['id', 'label'])
      const id = textAt(group.id, `${path}/id`)
      textAt(group.label, `${path}/label`)
      if (groupIds.has(id)) invalid(`${path}/id`, 'Duplicate group ID')
      groupIds.add(id)
    })
  }
  if (ui.fields !== undefined) {
    for (const [pointer, inputField] of Object.entries(objectAt(ui.fields, '/uiSchema/fields'))) {
      const path = `/uiSchema/fields${pointerSegment(pointer)}`
      const target = fields.get(pointer)
      if (!target) invalid(path, 'Unknown parameter pointer')
      const field = objectAt(inputField, path, ['label', 'help', 'group', 'widget', 'visibleWhen'])
      if (field.label !== undefined) textAt(field.label, `${path}/label`)
      if (field.help !== undefined && typeof field.help !== 'string') invalid(`${path}/help`, 'Expected text')
      if (field.group !== undefined && (typeof field.group !== 'string' || !groupIds.has(field.group))) {
        invalid(`${path}/group`, 'Unknown group ID')
      }
      if (field.widget !== undefined && !isCompatibleWidget(target.schema, field.widget)) {
        invalid(`${path}/widget`, 'Widget is incompatible with this parameter')
      }
      if (field.visibleWhen !== undefined) {
        const conditionPath = `${path}/visibleWhen`
        const condition = objectAt(field.visibleWhen, conditionPath, ['field', 'equals'])
        if (target.required) invalid(conditionPath, 'Only optional fields can be hidden')
        const siblingPointer = textAt(condition.field, `${conditionPath}/field`)
        const sibling = fields.get(siblingPointer)
        if (!sibling || siblingPointer === pointer || sibling.parent !== target.parent || sibling.schema.type === 'object') {
          invalid(`${conditionPath}/field`, 'Expected a sibling scalar field')
        }
        if (!matchesType(sibling.schema.type, condition.equals)) {
          invalid(`${conditionPath}/equals`, 'Expected a value of the sibling field type')
        }
      }
    }
  }
  return ui as InteractionParameterUiSchema
}

function parseChoiceSlots(input: unknown): readonly InteractionChoiceSlot[] {
  if (input === undefined) return []
  const ids = new Set<string>()
  return arrayAt(input, '/choiceSlots').map((value, index) => {
    const path = `/choiceSlots/${index}`
    const slot = objectAt(value, path, ['id', 'label', 'followUp'])
    const id = textAt(slot.id, `${path}/id`)
    const label = textAt(slot.label, `${path}/label`)
    const followUp = slot.followUp === undefined ? 'allowed' : slot.followUp
    if (ids.has(id)) invalid(`${path}/id`, 'Duplicate choice slot ID')
    if (followUp !== 'required' && followUp !== 'forbidden' && followUp !== 'allowed') {
      invalid(`${path}/followUp`, 'Unsupported follow-up mode')
    }
    ids.add(id)
    return { id, label, followUp }
  })
}

function parsePreview(input: unknown, resolveUrl: (address: string) => string): InteractionAuthoring['preview'] {
  const preview = objectAt(input, '/preview', ['manifestUrl', 'startAt', 'media'])
  const startAt = objectAt(preview.startAt, '/preview/startAt', ['flowId', 'nodeId'])
  const media = objectAt(preview.media, '/preview/media')
  return {
    manifestUrl: resolveUrl(textAt(preview.manifestUrl, '/preview/manifestUrl')),
    startAt: {
      flowId: textAt(startAt.flowId, '/preview/startAt/flowId'),
      nodeId: textAt(startAt.nodeId, '/preview/startAt/nodeId'),
    },
    media: Object.fromEntries(Object.entries(media).map(([ref, address]) =>
      [textAt(ref, '/preview/media'), resolveUrl(textAt(address, `/preview/media${pointerSegment(ref)}`))])),
  }
}

function freezeJson<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeJson(child)
    Object.freeze(value)
  }
  return value
}

export function parseInteractionAuthoring(input: unknown, resolveUrl: (address: string) => string): InteractionAuthoring {
  const authoring = objectAt(input, '', [
    'schemaVersion', 'name', 'thumbnailUrl', 'templates', 'paramsSchema', 'uiSchema', 'defaultConfig', 'choiceSlots', 'preview',
  ])
  if (authoring.schemaVersion !== 1) invalid('/schemaVersion', 'Unsupported description version')
  const supported = arrayAt(authoring.templates, '/templates')
  if (!supported.length || new Set(supported).size !== supported.length
    || !supported.every((value): value is FilmInteractionTemplate => templates.some((template) => value === template))) {
    invalid('/templates', 'Expected distinct supported templates')
  }
  const paramsSchema = parseSchema(authoring.paramsSchema, '/paramsSchema', true) as InteractionParameterObjectSchema
  const uiSchema = parseUiSchema(authoring.uiSchema, paramsSchema)
  const issues: InteractionConfigIssue[] = []
  collectIssues(paramsSchema, authoring.defaultConfig, '/defaultConfig', issues)
  if (issues[0]) invalid(issues[0].path, issues[0].message)
  return freezeJson({
    schemaVersion: 1,
    name: textAt(authoring.name, '/name'),
    ...(authoring.thumbnailUrl !== undefined && {
      thumbnailUrl: resolveUrl(textAt(authoring.thumbnailUrl, '/thumbnailUrl')),
    }),
    templates: supported,
    paramsSchema,
    uiSchema,
    defaultConfig: authoring.defaultConfig as InteractionAuthoring['defaultConfig'],
    choiceSlots: parseChoiceSlots(authoring.choiceSlots),
    preview: parsePreview(authoring.preview, resolveUrl),
  })
}
