import { useEffect, useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type {
  InteractiveCheck,
  InteractiveEdge,
  InteractiveEffect,
  InteractiveFlow,
  InteractiveProject,
  InteractiveRule,
  InteractiveVariable,
  NodeRef,
} from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'
import { interactiveResultRoutes } from './interactive-graph.js'
import { describeInteractiveEdge, useInteractiveLabels } from './interactive-labels.js'
import { InteractiveSelect } from './InteractiveSelect.js'

export type InteractiveComparisonOperator = InteractiveCheck['operator']

export interface InteractiveVariableGroups {
  global: InteractiveVariable[]
  local: InteractiveVariable[]
}

export function getPityVariableIds(project: InteractiveProject, flow: InteractiveFlow): ReadonlySet<string> {
  const globalIds = new Set(project.variables.map(({ id }) => id))
  const managed = new Set<string>()
  for (const current of project.flows) {
    for (const { challenge } of current.nodes) {
      const id = challenge?.kind === 'draw' ? challenge.pity?.variableId : undefined
      if (id && (current.id === flow.id || globalIds.has(id))) managed.add(id)
    }
  }
  return managed
}

export interface InteractiveVariableSession {
  upsertInteractiveVariable(
    flowId: string | null,
    variable: InteractiveVariable,
  ): void | Promise<void>
  removeInteractiveVariable(flowId: string | null, id: string): void | Promise<void>
}

type Copy = {
  panelTitle: string
  panelDescription: string
  global: string
  globalDescription: string
  local: string
  localDescription: string
  emptyVariables: string
  boolean: string
  integer: string
  initialValue: string
  booleanVariable: string
  integerVariable: string
  defaultVariableName: (index: number) => string
  addBooleanIn: (scope: string) => string
  addIntegerIn: (scope: string) => string
  variableName: (scope: string, index: number) => string
  variableInitial: (scope: string, index: number) => string
  nameLabel: string
  variableLabel: string
  operatorLabel: string
  valueLabel: string
  deleteVariable: (name: string) => string
  nameRequired: string
  duplicateName: string
  mutationFailed: string
  yes: string
  no: string
  set: string
  add: string
  equals: string
  notEquals: string
  greaterThan: string
  greaterThanOrEqual: string
  lessThan: string
  lessThanOrEqual: string
  conditionTitle: string
  conditionDescription: string
  addCondition: string
  conditionN: (index: number) => string
  conditionVariable: (index: number) => string
  conditionOperator: (index: number) => string
  conditionValue: (index: number) => string
  deleteCondition: (index: number) => string
  modeLabel: string
  all: string
  any: string
  selectVariable: string
  missingVariable: string
  noVariables: string
  effectsTitle: string
  effectsDescription: string
  addEffect: string
  effectN: (index: number) => string
  effectVariable: (index: number) => string
  effectOperation: (index: number) => string
  effectValue: (index: number) => string
  deleteEffect: (index: number) => string
  unableToDelete: (name: string) => string
  blockedDescription: string
  referencesTitle: string
  node: string
  edge: string
  action: string
  conditionUsage: string
  effectUsage: string
  close: string
}

const COPY = {
  'zh-CN': {
    panelTitle: '变量设置',
    panelDescription: '管理跨流程共享和当前流程独有的状态。',
    global: '剧本全局',
    globalDescription: '所有流程共用，跨流程跳转时保留。',
    local: '当前流程',
    localDescription: '仅在本流程中可用，返回时保留。',
    emptyVariables: '暂无变量。',
    boolean: '布尔',
    integer: '整数',
    initialValue: '初值',
    booleanVariable: '布尔变量',
    integerVariable: '整数变量',
    defaultVariableName: (index) => `变量 ${index}`,
    addBooleanIn: (scope) => `在${scope}添加布尔变量`,
    addIntegerIn: (scope) => `在${scope}添加整数变量`,
    variableName: (scope, index) => `${scope}变量 ${index + 1} 名称`,
    variableInitial: (scope, index) => `${scope}变量 ${index + 1} 初值`,
    nameLabel: '变量名称',
    variableLabel: '变量',
    operatorLabel: '运算',
    valueLabel: '值',
    deleteVariable: (name) => `删除变量 ${name}`,
    nameRequired: '变量名称不能为空。',
    duplicateName: '同一作用域内的变量名称不能重复。',
    mutationFailed: '变量操作失败',
    yes: '是',
    no: '否',
    set: '设为',
    add: '增加',
    equals: '等于',
    notEquals: '不等于',
    greaterThan: '大于',
    greaterThanOrEqual: '大于等于',
    lessThan: '小于',
    lessThanOrEqual: '小于等于',
    conditionTitle: '变量条件',
    conditionDescription: '设置交互或连线可用时需要满足的变量条件。',
    addCondition: '添加条件',
    conditionN: (index) => `条件 ${index + 1}`,
    conditionVariable: (index) => `条件 ${index + 1} 变量`,
    conditionOperator: (index) => `条件 ${index + 1} 运算`,
    conditionValue: (index) => `条件 ${index + 1} 的值`,
    deleteCondition: (index) => `删除条件 ${index + 1}`,
    modeLabel: '条件组合方式',
    all: '全部满足',
    any: '任一满足',
    selectVariable: '选择变量',
    missingVariable: '该变量已被删除，请重新选择。',
    noVariables: '请先在变量设置中创建变量。',
    effectsTitle: '变量更新',
    effectsDescription: '选择要更新的变量、操作和数值。',
    addEffect: '添加变量更新',
    effectN: (index) => `更新 ${index + 1}`,
    effectVariable: (index) => `更新 ${index + 1} 变量`,
    effectOperation: (index) => `更新 ${index + 1} 运算`,
    effectValue: (index) => `更新 ${index + 1} 的值`,
    deleteEffect: (index) => `删除更新 ${index + 1}`,
    unableToDelete: (name) => `无法删除变量「${name}」`,
    blockedDescription: '该变量仍被以下节点或连线引用。请先移除这些引用，再删除变量。',
    referencesTitle: '引用位置',
    node: '节点',
    edge: '连线',
    action: '片中动作',
    conditionUsage: '变量条件',
    effectUsage: '变量更新',
    close: '关闭',
  },
  en: {
    panelTitle: 'Variables',
    panelDescription: 'Manage state shared across flows and state owned by this flow.',
    global: 'Project',
    globalDescription: 'Shared by every flow and preserved across transitions.',
    local: 'Current flow',
    localDescription: 'Available only in this flow and preserved when you return.',
    emptyVariables: 'No variables yet.',
    boolean: 'Boolean',
    integer: 'Integer',
    initialValue: 'Initial value',
    booleanVariable: 'Boolean variable',
    integerVariable: 'Integer variable',
    defaultVariableName: (index) => `Variable ${index}`,
    addBooleanIn: (scope) => `Add a boolean variable to ${scope}`,
    addIntegerIn: (scope) => `Add an integer variable to ${scope}`,
    variableName: (scope, index) => `${scope} variable ${index + 1} name`,
    variableInitial: (scope, index) => `${scope} variable ${index + 1} initial value`,
    nameLabel: 'Variable name',
    variableLabel: 'Variable',
    operatorLabel: 'Operator',
    valueLabel: 'Value',
    deleteVariable: (name) => `Delete variable ${name}`,
    nameRequired: 'A variable name is required.',
    duplicateName: 'Variable names must be unique within the same scope.',
    mutationFailed: 'Variable operation failed',
    yes: 'Yes',
    no: 'No',
    set: 'Set',
    add: 'Add',
    equals: 'Equals',
    notEquals: 'Does not equal',
    greaterThan: 'Greater than',
    greaterThanOrEqual: 'Greater than or equal',
    lessThan: 'Less than',
    lessThanOrEqual: 'Less than or equal',
    conditionTitle: 'Variable conditions',
    conditionDescription: 'Set the variable conditions that make an interaction or edge available.',
    addCondition: 'Add condition',
    conditionN: (index) => `Condition ${index + 1}`,
    conditionVariable: (index) => `Condition ${index + 1} variable`,
    conditionOperator: (index) => `Condition ${index + 1} operator`,
    conditionValue: (index) => `Condition ${index + 1} value`,
    deleteCondition: (index) => `Delete condition ${index + 1}`,
    modeLabel: 'Condition match mode',
    all: 'Match all',
    any: 'Match any',
    selectVariable: 'Select a variable',
    missingVariable: 'This variable was deleted. Select another variable.',
    noVariables: 'Create a variable before adding a condition.',
    effectsTitle: 'Variable effects',
    effectsDescription: 'Choose the variable, operation, and value for each update.',
    addEffect: 'Add variable effect',
    effectN: (index) => `Effect ${index + 1}`,
    effectVariable: (index) => `Effect ${index + 1} variable`,
    effectOperation: (index) => `Effect ${index + 1} operation`,
    effectValue: (index) => `Effect ${index + 1} value`,
    deleteEffect: (index) => `Delete effect ${index + 1}`,
    unableToDelete: (name) => `Cannot delete variable “${name}”`,
    blockedDescription:
      'This variable is still referenced by the following nodes or edges. Remove those references before deleting it.',
    referencesTitle: 'Referenced by',
    node: 'Node',
    edge: 'Edge',
    action: 'In-video action',
    conditionUsage: 'Variable condition',
    effectUsage: 'Variable effect',
    close: 'Close',
  },
} satisfies Record<'zh-CN' | 'en', Copy>

const OPERATORS: readonly InteractiveComparisonOperator[] = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
]

const BOOLEAN_OPERATORS: readonly InteractiveComparisonOperator[] = ['eq', 'ne']

let variableSequence = 0

function createVariableId(): string {
  variableSequence += 1
  return `interactive-variable-${Date.now().toString(36)}-${variableSequence.toString(36)}`
}

function useCopy(): Copy {
  const { i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? i18n.language
  return language.startsWith('zh') ? COPY['zh-CN'] : COPY.en
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function operatorLabel(copy: Copy, operator: InteractiveComparisonOperator): string {
  switch (operator) {
    case 'eq':
      return copy.equals
    case 'ne':
      return copy.notEquals
    case 'gt':
      return copy.greaterThan
    case 'gte':
      return copy.greaterThanOrEqual
    case 'lt':
      return copy.lessThan
    case 'lte':
      return copy.lessThanOrEqual
  }
}

function allVariables(variableGroups: InteractiveVariableGroups): InteractiveVariable[] {
  return [...variableGroups.global, ...variableGroups.local]
}

function firstVariable(variableGroups: InteractiveVariableGroups): InteractiveVariable | undefined {
  return variableGroups.global[0] ?? variableGroups.local[0]
}

function defaultName(variables: readonly InteractiveVariable[], copy: Copy): string {
  const names = new Set(variables.map(({ name }) => name))
  let index = variables.length + 1
  while (names.has(copy.defaultVariableName(index))) index += 1
  return copy.defaultVariableName(index)
}

function createVariable(
  variables: readonly InteractiveVariable[],
  type: InteractiveVariable['type'],
  copy: Copy,
): InteractiveVariable {
  const id = createVariableId()
  const name = defaultName(variables, copy)
  return type === 'boolean'
    ? { id, name, type: 'boolean', initial: false }
    : { id, name, type: 'integer', initial: 0 }
}

function isBooleanOperator(operator: InteractiveComparisonOperator): boolean {
  return operator === 'eq' || operator === 'ne'
}

function normalizeCheck(
  check: InteractiveCheck,
  variable: InteractiveVariable,
): InteractiveCheck {
  if (variable.type === 'boolean') {
    return {
      variableId: variable.id,
      operator: isBooleanOperator(check.operator) ? check.operator : 'eq',
      value: typeof check.value === 'boolean' ? check.value : variable.initial,
    }
  }
  return {
    variableId: variable.id,
    operator: check.operator,
    value: typeof check.value === 'number' ? check.value : variable.initial,
  }
}

function normalizeEffect(
  effect: InteractiveEffect,
  variable: InteractiveVariable,
): InteractiveEffect {
  if (variable.type === 'boolean') {
    return {
      variableId: variable.id,
      operation: 'set',
      value: typeof effect.value === 'boolean' ? effect.value : variable.initial,
    }
  }
  return {
    variableId: variable.id,
    operation: effect.operation,
    value: typeof effect.value === 'number' ? effect.value : variable.initial,
  }
}

function VariableSelect({
  variables,
  variableId,
  label,
  copy,
  readOnlyVariableIds,
  onChange,
}: {
  variables: InteractiveVariableGroups
  variableId: string
  label: string
  copy: Copy
  readOnlyVariableIds?: ReadonlySet<string> | undefined
  onChange: (variable: InteractiveVariable) => void
}) {
  const labels = useInteractiveLabels()
  const known = allVariables(variables).some(({ id }) => id === variableId)
  const empty = variables.global.length === 0 && variables.local.length === 0
  return (
    <InteractiveSelect
      label={label}
      invalid={!known && variableId !== ''}
      disabled={empty}
      value={known ? variableId : null}
      placeholder={copy.selectVariable}
      groups={[
        { id: 'global', label: copy.global, variables: variables.global },
        { id: 'local', label: copy.local, variables: variables.local },
      ].filter((group) => group.variables.length > 0).map((group) => ({
        id: group.id,
        label: group.label,
        options: group.variables.map(({ id, name }) => readOnlyVariableIds?.has(id)
          ? { value: id, label: `${name} · ${labels.pityManaged}`, disabled: true }
          : { value: id, label: name }),
      }))}
      onChange={(id) => {
        const variable = allVariables(variables).find((item) => item.id === id)
        if (variable) onChange(variable)
      }}
    />
  )
}

function NumberValueInput({
  value,
  label,
  onChange,
}: {
  value: number
  label: string
  onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState(String(value))

  useEffect(() => {
    setDraft(String(value))
  }, [value])

  return (
    <Input
      aria-label={label}
      className="w-full"
      inputMode="numeric"
      step={1}
      type="number"
      value={draft}
      onBlur={() => setDraft(String(value))}
      onChange={(event) => {
        setDraft(event.target.value)
        if (Number.isSafeInteger(event.target.valueAsNumber)) {
          onChange(event.target.valueAsNumber)
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}

function ValueControl({
  variable,
  value,
  label,
  copy,
  onChange,
}: {
  variable: InteractiveVariable | undefined
  value: boolean | number
  label: string
  copy: Copy
  onChange: (value: boolean | number) => void
}) {
  if (
    variable?.type === 'boolean' ||
    (variable === undefined && typeof value === 'boolean')
  ) {
    return (
      <InteractiveSelect
        label={label}
        value={value === true ? 'true' : 'false'}
        options={[{ value: 'true', label: copy.yes }, { value: 'false', label: copy.no }]}
        onChange={(next) => onChange(next === 'true')}
      />
    )
  }
  return (
    <NumberValueInput
      label={label}
      value={typeof value === 'number' ? value : 0}
      onChange={onChange}
    />
  )
}

function Fieldset({
  legend,
  children,
  action,
  compact,
}: {
  legend: string
  children: ReactNode
  action?: ReactNode
  compact?: boolean | undefined
}) {
  const heading = <div className={cn('mb-2 flex items-center justify-between gap-2', compact && 'mb-0 self-start')}>
    <p className={cn('text-xs font-semibold text-foreground', compact && 'sr-only')}>{legend}</p>
    {action}
  </div>
  return (
    <div
      role="group"
      aria-label={legend}
      className={cn('min-w-0 rounded-lg border border-border/80 p-2',
        compact && 'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-1 p-1.5')}
    >
      {!compact && heading}
      <div className="min-w-0">{children}</div>
      {compact && heading}
    </div>
  )
}

export function InteractiveEdgeRuleEditor({
  variables,
  rule,
  onChange,
  compact,
}: {
  variables: InteractiveVariableGroups
  rule?: InteractiveRule | undefined
  onChange: (rule: InteractiveRule | undefined) => void
  compact?: boolean
}) {
  const copy = useCopy()
  const descriptionId = useId()
  const checks = rule?.checks ?? []
  const mode = rule?.mode ?? 'all'
  const available = allVariables(variables)

  const updateChecks = (next: InteractiveCheck[], nextMode = mode) => {
    onChange(next.length === 0 ? undefined : { mode: nextMode, checks: next })
  }

  const patchCheck = (index: number, next: InteractiveCheck) => {
    updateChecks(checks.map((check, checkIndex) => (checkIndex === index ? next : check)))
  }

  return (
    <section
      aria-label={copy.conditionTitle}
      aria-describedby={descriptionId}
      className="space-y-3"
    >
      <p id={descriptionId} className="sr-only">
        {copy.conditionDescription}
      </p>
      {checks.length > 0 && (
        <div className="space-y-2">
          <div className="grid gap-1 text-xs text-muted-foreground">
            <span>{copy.modeLabel}</span>
            <InteractiveSelect
              label={copy.modeLabel}
              value={mode}
              options={[{ value: 'all', label: copy.all }, { value: 'any', label: copy.any }]}
              onChange={(next) => updateChecks(checks, next)}
            />
          </div>
          {checks.map((check, index) => {
            const variable = available.find(({ id }) => id === check.variableId)
            const operators = variable?.type === 'boolean' ? BOOLEAN_OPERATORS : OPERATORS
            const booleanMatches = BOOLEAN_OPERATORS.flatMap((operator) => [true, false].map((value) => ({
              operator, value, key: operator + ':' + String(value),
              label: operatorLabel(copy, operator) + ' ' + (value ? copy.yes : copy.no),
            })))
            return (
              <Fieldset
                key={`${check.variableId}:${index}`}
                legend={copy.conditionN(index)}
                compact={compact}
                action={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={copy.deleteCondition(index)}
                    onClick={() => updateChecks(checks.filter((_, checkIndex) => checkIndex !== index))}
                  >
                    ×
                  </Button>
                }
              >
                <div className={cn('grid gap-2', compact && 'grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] items-center gap-1.5')}>
                  <div className="grid min-w-0 gap-1 text-[0.7rem] text-muted-foreground">
                    <span className={compact ? 'sr-only' : undefined}>{copy.variableLabel}</span>
                    <VariableSelect
                      variables={variables}
                      variableId={check.variableId}
                      label={copy.conditionVariable(index)}
                      copy={copy}
                      onChange={(nextVariable) =>
                        patchCheck(index, normalizeCheck(check, nextVariable))
                      }
                    />
                  </div>
                  {compact && variable?.type === 'boolean' ? <InteractiveSelect label={copy.conditionValue(index)}
                    value={check.operator + ':' + String(check.value)}
                    options={booleanMatches.map(({ key, label }) => ({ value: key, label }))}
                    onChange={(key) => {
                      const match = booleanMatches.find((candidate) => candidate.key === key)
                      if (match) patchCheck(index, { ...check, operator: match.operator, value: match.value })
                    }} /> : <div className={cn('grid min-w-0 grid-cols-2 gap-2', compact && 'gap-1')}>
                    <div className="grid min-w-0 gap-1 text-[0.7rem] text-muted-foreground">
                      <span className={compact ? 'sr-only' : undefined}>{copy.operatorLabel}</span>
                      <InteractiveSelect
                        label={copy.conditionOperator(index)}
                        disabled={!variable}
                        value={check.operator}
                        options={operators.map((operator) => ({ value: operator, label: operatorLabel(copy, operator) }))}
                        onChange={(operator) => patchCheck(index, { ...check, operator })}
                      />
                    </div>
                    <div className="grid min-w-0 gap-1 text-[0.7rem] text-muted-foreground">
                      <span className={compact ? 'sr-only' : undefined}>{copy.valueLabel}</span>
                      <ValueControl
                        variable={variable}
                        value={check.value}
                        label={copy.conditionValue(index)}
                        copy={copy}
                        onChange={(value) => patchCheck(index, { ...check, value })}
                      />
                    </div>
                  </div>}
                </div>
                {!variable && (
                  <p className="mt-1.5 text-xs text-destructive" role="alert">
                    {copy.missingVariable}
                  </p>
                )}
              </Fieldset>
            )
          })}
        </div>
      )}
      {available.length === 0 ? (
        <p className="text-xs text-muted-foreground">{copy.noVariables}</p>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={copy.addCondition}
          className="w-full"
          onClick={() => {
            const variable = firstVariable(variables)
            if (!variable) return
            updateChecks([
              ...checks,
              {
                variableId: variable.id,
                operator: 'eq',
                value: variable.initial,
              },
            ])
          }}
        >
          + {copy.addCondition}
        </Button>
      )}
    </section>
  )
}

export function InteractiveEffectsEditor({
  variables,
  effects,
  readOnlyVariableIds,
  onChange,
  compact,
}: {
  variables: InteractiveVariableGroups
  effects: InteractiveEffect[]
  readOnlyVariableIds?: ReadonlySet<string> | undefined
  onChange: (effects: InteractiveEffect[]) => void
  compact?: boolean
}) {
  const copy = useCopy()
  const labels = useInteractiveLabels()
  const descriptionId = useId()
  const available = allVariables(variables)
  const editable = readOnlyVariableIds ? {
    global: variables.global.filter(({ id }) => !readOnlyVariableIds.has(id)),
    local: variables.local.filter(({ id }) => !readOnlyVariableIds.has(id)),
  } : variables
  const initialVariable = firstVariable(editable)

  const patchEffect = (index: number, next: InteractiveEffect) => {
    onChange(effects.map((effect, effectIndex) => (effectIndex === index ? next : effect)))
  }

  return (
    <section
      aria-label={copy.effectsTitle}
      aria-describedby={descriptionId}
      className="space-y-3"
    >
      <p id={descriptionId} className="sr-only">
        {copy.effectsDescription}
      </p>
      {effects.length > 0 && (
        <div className="space-y-2">
          {effects.map((effect, index) => {
            const variable = available.find(({ id }) => id === effect.variableId)
            return (
              <Fieldset
                key={`${effect.variableId}:${index}`}
                legend={copy.effectN(index)}
                compact={compact}
                action={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={copy.deleteEffect(index)}
                    onClick={() =>
                      onChange(effects.filter((_, effectIndex) => effectIndex !== index))
                    }
                  >
                    ×
                  </Button>
                }
              >
                {readOnlyVariableIds?.has(effect.variableId) ? (
                  <p className="text-xs text-muted-foreground">{variable?.name ?? effect.variableId} · {labels.pityManaged}</p>
                ) : <div className={cn('grid gap-2', compact && 'grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] items-center gap-1.5')}>
                  <div className="grid min-w-0 gap-1 text-[0.7rem] text-muted-foreground">
                    <span className={compact ? 'sr-only' : undefined}>{copy.variableLabel}</span>
                    <VariableSelect
                      variables={variables}
                      readOnlyVariableIds={readOnlyVariableIds}
                      variableId={effect.variableId}
                      label={copy.effectVariable(index)}
                      copy={copy}
                      onChange={(nextVariable) =>
                        patchEffect(index, normalizeEffect(effect, nextVariable))
                      }
                    />
                  </div>
                  {compact && variable?.type === 'boolean' ? <InteractiveSelect label={copy.effectValue(index)}
                    value={String(effect.value)} options={[
                      { value: 'true', label: copy.set + ' ' + copy.yes },
                      { value: 'false', label: copy.set + ' ' + copy.no },
                    ]}
                    onChange={(value) => patchEffect(index, { ...effect, operation: 'set', value: value === 'true' })} />
                    : <div className={cn('grid min-w-0 grid-cols-2 gap-2', compact && 'gap-1')}>
                    <div className="grid min-w-0 gap-1 text-[0.7rem] text-muted-foreground">
                      <span className={compact ? 'sr-only' : undefined}>{copy.operatorLabel}</span>
                      <InteractiveSelect<InteractiveEffect['operation']>
                        label={copy.effectOperation(index)}
                        disabled={!variable}
                        value={effect.operation}
                        options={variable?.type === 'integer'
                          ? [{ value: 'set', label: copy.set }, { value: 'add', label: copy.add }]
                          : [{ value: 'set', label: copy.set }]}
                        onChange={(operation) => patchEffect(index, { ...effect, operation })}
                      />
                    </div>
                    <div className="grid min-w-0 gap-1 text-[0.7rem] text-muted-foreground">
                      <span className={compact ? 'sr-only' : undefined}>{copy.valueLabel}</span>
                      <ValueControl
                        variable={variable}
                        value={effect.value}
                        label={copy.effectValue(index)}
                        copy={copy}
                        onChange={(value) => patchEffect(index, { ...effect, value })}
                      />
                    </div>
                  </div>}
                </div>}
                {!variable && (
                  <p className="mt-1.5 text-xs text-destructive" role="alert">
                    {copy.missingVariable}
                  </p>
                )}
              </Fieldset>
            )
          })}
        </div>
      )}
      {initialVariable ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={copy.addEffect}
          className="w-full"
          onClick={() => {
            onChange([
              ...effects,
              {
                variableId: initialVariable.id,
                operation: 'set',
                value: initialVariable.initial,
              },
            ])
          }}
        >
          + {copy.addEffect}
        </Button>
      ) : (available.length === 0 || effects.length === 0) && (
        <p className="text-xs text-muted-foreground">{available.length ? labels.pityManaged : copy.noVariables}</p>
      )}
    </section>
  )
}

type VariableReference = {
  kind: 'node' | 'edge'
  label: string
  detail: string
}

function endpointLabel(
  project: InteractiveProject,
  ref: NodeRef,
): string {
  const flow = project.flows.find(({ id }) => id === ref.flowId)
  const node = flow?.nodes.find(({ id }) => id === ref.nodeId)
  return node?.name ?? ref.nodeId
}

function collectReferences(
  project: InteractiveProject,
  scopeId: string | null,
  variableId: string,
  copy: Copy,
  labels: ReturnType<typeof useInteractiveLabels>,
): VariableReference[] {
  const references: VariableReference[] = []
  const usesVariable = ({ variableId: id }: { variableId: string }) => id === variableId
  const hasEffect = (effects: readonly InteractiveEffect[] | undefined) => effects?.some(usesVariable)
  function usagesFor({ rule, effects }: Pick<InteractiveEdge, 'rule' | 'effects'>): string[] {
    const usages: string[] = []
    if (rule?.checks.some(usesVariable)) usages.push(copy.conditionUsage)
    if (hasEffect(effects)) usages.push(copy.effectUsage)
    return usages
  }

  for (const flow of project.flows) {
    if (scopeId !== null && flow.id !== scopeId) continue
    const resultRoutes = interactiveResultRoutes(flow, labels)
    for (const node of flow.nodes) {
      const usages = usagesFor(node)
      for (const [path, binding] of Object.entries(node.interactionPlugin?.pathBindings ?? {})) {
        if (hasEffect(binding.onSelectEffects)) usages.push(`${binding.label ?? path} · ${copy.effectUsage}`)
      }
      if (node.action) {
        const actionUsages = usagesFor(node.action)
        if (actionUsages.length > 0) usages.push(`${copy.action} ${node.action.label} · ${actionUsages.join(' / ')}`)
      }
      const challenge = node.challenge
      if (challenge?.kind === 'unlock') {
        if (hasEffect(challenge.successEffects)) usages.push(`${challenge.label} · ${labels.unlockSuccess}`)
        if (hasEffect(challenge.failureEffects)) usages.push(`${challenge.label} · ${labels.unlockFailure}`)
        if (hasEffect(challenge.lockedEffects)) usages.push(`${challenge.label} · ${labels.unlockLocked}`)
      } else if (challenge?.kind === 'draw') {
        for (const outcome of challenge.outcomes) {
          if (hasEffect(outcome.effects)) usages.push(`${challenge.label} · ${outcome.label} · ${copy.effectUsage}`)
        }
        if (challenge.pity?.variableId === variableId) usages.push(`${challenge.label} · ${labels.pity}`)
      }
      if (usages.length === 0) continue
      references.push({
        kind: 'node',
        label: `${node.name}（${flow.name}）`,
        detail: usages.join(' / '),
      })
    }
    for (const edge of flow.edges) {
      const usages = usagesFor(edge)
      if (hasEffect(edge.onAcceptEffects)) usages.push(labels.acceptEffects)
      for (const option of edge.followUp?.options ?? []) {
        if (hasEffect(option.effects)) usages.push(`${option.label} · ${copy.effectUsage}`)
      }
      if (usages.length === 0) continue
      references.push({
        kind: 'edge',
        label: `${describeInteractiveEdge(edge, labels, resultRoutes.get(edge.id)?.label) || edge.id}（${flow.name}）`,
        detail: `${endpointLabel(project, edge.from)} → ${endpointLabel(project, edge.to)} · ${usages.join(' / ')}`,
      })
    }
  }
  return references
}

function VariableRow({
  variable,
  index,
  group,
  scopeId,
  scopeLabel,
  copy,
  onUpsert,
  onDelete,
}: {
  variable: InteractiveVariable
  index: number
  group: readonly InteractiveVariable[]
  scopeId: string | null
  scopeLabel: string
  copy: Copy
  onUpsert: (variable: InteractiveVariable) => void
  onDelete: (scopeId: string | null, variable: InteractiveVariable) => void
}) {
  const errorId = useId()
  const [name, setName] = useState(variable.name)
  const [nameError, setNameError] = useState<string | null>(null)

  useEffect(() => {
    setName(variable.name)
  }, [variable.id, variable.name])

  const commitName = () => {
    const nextName = name.trim()
    if (!nextName) {
      setNameError(copy.nameRequired)
      return
    }
    if (group.some((item) => item.id !== variable.id && item.name === nextName)) {
      setNameError(copy.duplicateName)
      return
    }
    setNameError(null)
    if (nextName !== variable.name) {
      onUpsert({ ...variable, name: nextName })
    }
  }

  return (
    <div className="grid gap-2 rounded-md border border-border/70 p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="rounded-md bg-muted px-1.5 py-0.5 text-[0.7rem] text-muted-foreground">
          {variable.type === 'boolean' ? copy.boolean : copy.integer}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={copy.deleteVariable(variable.name)}
          onClick={() => onDelete(scopeId, variable)}
        >
          ×
        </Button>
      </div>
      <label className="grid gap-1 text-[0.7rem] text-muted-foreground">
        <span>{copy.nameLabel}</span>
        <Input
          aria-label={copy.variableName(scopeLabel, index)}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? errorId : undefined}
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            if (nameError) setNameError(null)
          }}
          onBlur={commitName}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
        />
        {nameError && (
          <span id={errorId} role="alert" className="text-xs text-destructive">
            {nameError}
          </span>
        )}
      </label>
      <div className="grid gap-1 text-[0.7rem] text-muted-foreground">
        <span>{copy.initialValue}</span>
        <ValueControl
          variable={variable}
          value={variable.initial}
          label={copy.variableInitial(scopeLabel, index)}
          copy={copy}
          onChange={(initial) => {
            if (variable.type === 'boolean' && typeof initial === 'boolean') {
              onUpsert({ ...variable, initial })
            } else if (variable.type === 'integer' && typeof initial === 'number') {
              onUpsert({ ...variable, initial })
            }
          }}
        />
      </div>
    </div>
  )
}

export function InteractiveVariablePanel({
  project,
  flow,
  session,
}: {
  project: InteractiveProject
  flow: InteractiveFlow | null
  session: InteractiveVariableSession
}) {
  const copy = useCopy()
  const labels = useInteractiveLabels()
  const descriptionId = useId()
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [blockedDelete, setBlockedDelete] = useState<{
    variable: InteractiveVariable
    references: VariableReference[]
  } | null>(null)

  const scopes = useMemo(
    () => [
      {
        id: null,
        label: copy.global,
        description: copy.globalDescription,
        variables: project.variables,
      },
      ...(flow
        ? [
            {
              id: flow.id,
              label: copy.local,
              description: `${copy.localDescription} · ${flow.name}`,
              variables: flow.variables,
            },
          ]
        : []),
    ],
    [copy.global, copy.globalDescription, copy.local, copy.localDescription, flow, project.variables],
  )

  const runMutation = async (action: () => void | Promise<void>) => {
    setMutationError(null)
    try {
      await action()
    } catch (error) {
      setMutationError(errorMessage(error))
    }
  }

  const upsert = (scopeId: string | null, variable: InteractiveVariable) => {
    void runMutation(() => session.upsertInteractiveVariable(scopeId, variable))
  }

  const requestDelete = (scopeId: string | null, variable: InteractiveVariable) => {
    const references = collectReferences(project, scopeId, variable.id, copy, labels)
    if (references.length > 0) {
      setBlockedDelete({ variable, references })
      return
    }
    void runMutation(() => session.removeInteractiveVariable(scopeId, variable.id))
  }

  return (
    <section
      aria-label={copy.panelTitle}
      aria-describedby={descriptionId}
      className="space-y-3"
    >
      <p id={descriptionId} className="sr-only">
        {copy.panelDescription}
      </p>

      {mutationError && (
        <Alert variant="destructive">
          <AlertTitle>{copy.mutationFailed}</AlertTitle>
          <AlertDescription>{mutationError}</AlertDescription>
        </Alert>
      )}

      {scopes.map((scope) => (
        <section
          key={scope.id ?? 'global'}
          aria-label={scope.label}
          className="space-y-2 rounded-lg border border-border p-3"
        >
          <div>
            <h3 className="text-xs font-semibold">
              {scope.id === null ? copy.global : `${copy.local} · ${flow?.name}`}
            </h3>
            <p className="mt-0.5 text-[0.7rem] text-muted-foreground">{scope.description}</p>
          </div>
          {scope.variables.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-2.5 py-2 text-xs text-muted-foreground">
              {copy.emptyVariables}
            </p>
          ) : (
            <div className="space-y-2">
              {scope.variables.map((variable, index) => (
                <VariableRow
                  key={variable.id}
                  variable={variable}
                  index={index}
                  group={scope.variables}
                  scopeId={scope.id}
                  scopeLabel={scope.label}
                  copy={copy}
                  onUpsert={(next) => upsert(scope.id, next)}
                  onDelete={requestDelete}
                />
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={copy.addBooleanIn(scope.label)}
              onClick={() => upsert(scope.id, createVariable(scope.variables, 'boolean', copy))}
            >
              + {copy.booleanVariable}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={copy.addIntegerIn(scope.label)}
              onClick={() => upsert(scope.id, createVariable(scope.variables, 'integer', copy))}
            >
              + {copy.integerVariable}
            </Button>
          </div>
        </section>
      ))}

      <AlertDialog
        open={blockedDelete !== null}
        onOpenChange={(open) => {
          if (!open) setBlockedDelete(null)
        }}
      >
        <AlertDialogContent size="default" className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {copy.unableToDelete(blockedDelete?.variable.name ?? '')}
            </AlertDialogTitle>
            <AlertDialogDescription>{copy.blockedDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          {blockedDelete && (
            <ul aria-label={copy.referencesTitle} className="space-y-2 text-sm">
              {blockedDelete.references.map((reference, index) => (
                <li
                  key={`${reference.kind}:${reference.label}:${index}`}
                  className="rounded-md border border-border bg-muted/40 px-2.5 py-2"
                >
                  <div className="flex items-start gap-2">
                    <span className="shrink-0 rounded bg-background px-1.5 py-0.5 text-[0.7rem] text-muted-foreground ring-1 ring-border">
                      {reference.kind === 'node' ? copy.node : copy.edge}
                    </span>
                    <span className="min-w-0 break-words font-medium">{reference.label}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{reference.detail}</p>
                </li>
              ))}
            </ul>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>{copy.close}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
