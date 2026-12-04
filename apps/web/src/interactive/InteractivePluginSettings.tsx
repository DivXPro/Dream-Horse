import { WarningCircle } from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import { InteractivePluginRefSchema, type InteractivePluginRef, type InteractiveTemplate } from '@dreamloom/script-core'
import { migrateInteractionConfig, validateInteractionConfig, type InteractionComponentDefinition } from '@dreamloom/wrangler-player'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { InteractionParameterForm } from './InteractionParameterForm.js'
import { InteractiveSelect } from './InteractiveSelect.js'
import {
  bindingEdge, validateInteractionBindings, type InteractionChoice,
} from './interaction-bindings.js'
import { useInteractionComponents } from './interaction-catalog.js'
import { useInteractionWorkshopLabels } from './interaction-workshop-labels.js'
import { useInteractiveLabels } from './interactive-labels.js'

type SettingsProps = {
  choices: readonly InteractionChoice[]
  template: InteractiveTemplate | undefined
  value: InteractivePluginRef | undefined
  onChange: (value: InteractivePluginRef | undefined) => void
  definition?: InteractionComponentDefinition | undefined
  locked?: boolean
  onDraftChange?: ((value: InteractivePluginRef | undefined, valid: boolean) => void) | undefined
}

const componentKey = ({ id, version }: { id: string; version: string }) => `${id}@${version}`
const fallbackComponent = 'default'

export function createInteractivePluginDraft(
  definition: InteractionComponentDefinition, previous?: InteractivePluginRef,
): InteractivePluginRef {
  const { id, version, authoring } = definition
  const previousRelease = previous?.id === id ? previous : undefined
  const slotBindings = Object.fromEntries(authoring.choiceSlots.flatMap(({ id: slot }) => {
    const edge = bindingEdge(previous?.slotBindings, slot)
    return edge === undefined ? [] : [[slot, edge]]
  }))
  return {
    id, version,
    config: migrateInteractionConfig(definition, previousRelease?.config),
    ...(authoring.choiceSlots.length > 0 && { slotBindings }),
  }
}

function LegacyComponentForm({ choices, value, onChange, locked, onDraftChange }: Omit<SettingsProps, 'template'>) {
  const labels = useInteractiveLabels()
  const [id, setId] = useState(value?.id ?? '')
  const [version, setVersion] = useState(value?.version ?? '1.0.0')
  const [configText, setConfigText] = useState(() => JSON.stringify(value?.config ?? {}, null, 2))
  const [submitted, setSubmitted] = useState(false)
  const draft = useMemo(() => {
    try {
      const config: unknown = JSON.parse(configText)
      const parsed = InteractivePluginRefSchema.safeParse({ ...value, id: id.trim(), version: version.trim(), config })
      return parsed.success ? parsed.data : undefined
    } catch {
      return undefined
    }
  }, [id, version, configText, value])
  useEffect(() => {
    onDraftChange?.(draft, draft !== undefined)
  }, [draft, onDraftChange])

  const fields = (
    <>
      <label className="grid gap-1 text-xs font-medium">
        {labels.pluginId}
        <Input name="id" required readOnly={locked} value={id} spellCheck={false}
          onChange={(event) => setId(event.currentTarget.value)} />
      </label>
      <label className="grid gap-1 text-xs font-medium">
        {labels.pluginVersion}
        <Input name="version" required readOnly={locked} value={version} spellCheck={false}
          onChange={(event) => setVersion(event.currentTarget.value)} />
      </label>
      <label className="grid gap-1 text-xs font-medium">
        {labels.pluginConfig}
        <Textarea className="font-mono text-xs" name="config" rows={4}
          value={configText} spellCheck={false} onChange={(event) => setConfigText(event.currentTarget.value)} />
      </label>
      {choices.length > 0 && <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground">{labels.choiceReferences}</summary>
        <div className="mt-2 grid gap-1.5">
          {choices.map(({ id, label }) => (
            <label key={id} className="grid min-w-0 gap-1">
              {label || id}
              <Input aria-label={`${label || id} ID`} value={id} readOnly className="h-7 font-mono text-xs"
                onFocus={(event) => event.currentTarget.select()} />
            </label>
          ))}
        </div>
      </details>}
      {!draft && (submitted || onDraftChange) && <p role="alert" className="text-xs text-destructive">{labels.invalidPluginConfig}</p>}
    </>
  )
  if (onDraftChange) return <div className="grid min-w-0 gap-2">{fields}</div>
  return (
    <form className="grid min-w-0 gap-2" onChange={() => setSubmitted(false)} onSubmit={(event) => {
      event.preventDefault()
      setSubmitted(true)
      if (draft) onChange(draft)
    }}>
      {fields}
      <div className="flex flex-wrap justify-end gap-1">
        {value && !locked && <Button type="button" variant="ghost" size="xs" onClick={() => onChange(undefined)}>
          {labels.removePlugin}
        </Button>}
        <Button type="submit" variant="outline" size="xs">{labels.savePlugin}</Button>
      </div>
    </form>
  )
}

function CatalogComponentForm({
  choices, template, value, onChange, definition, locked, onDraftChange, components,
}: SettingsProps & {
  components: readonly InteractionComponentDefinition[]
}) {
  const labels = useInteractiveLabels()
  const workshop = useInteractionWorkshopLabels()
  const [draft, setDraft] = useState(() => definition && (!value || componentKey(value) !== componentKey(definition))
    ? createInteractivePluginDraft(definition, value) : value)
  const selected = definition ?? (draft && components.find((item) => componentKey(item) === componentKey(draft)))
  const compatible = components.filter(({ authoring }) => template !== undefined && authoring.templates.includes(template))
  const supportsTemplate = selected && template !== undefined && selected.authoring.templates.includes(template)
  const options = [
    { value: fallbackComponent, label: labels.defaultRenderer },
    ...compatible.map((item) => ({ value: componentKey(item), label: `${item.authoring.name} · ${item.version}` })),
  ]
  if (draft && !supportsTemplate) {
    options.push({ value: componentKey(draft), label: componentKey(draft) })
  }

  function pickComponent(key: string) {
    if (key === fallbackComponent) {
      setDraft(undefined)
      return
    }
    const next = compatible.find((item) => componentKey(item) === key)
    if (!next) return
    setDraft(createInteractivePluginDraft(next, draft ?? value))
  }

  const issues = selected && validateInteractionBindings(selected.authoring.choiceSlots, draft?.slotBindings, choices)
  // The node editor saves the binding before its follow-up can be authored on the edge.
  const allowsFollowUpDraft = locked && template === 'choice-with-follow-up'
  const blockingIssue = Array.from(issues?.values() ?? []).some((issue) =>
    !allowsFollowUpDraft || issue !== 'requiresFollowUp')
  const isValid = !draft || Boolean(selected && supportsTemplate && !blockingIssue
    && validateInteractionConfig(selected, draft.config).length === 0)
  const reportDraft = locked && onDraftChange
  const unavailable = Boolean(draft && !selected)
  useEffect(() => {
    if (reportDraft && !unavailable) reportDraft(draft, isValid)
  }, [reportDraft, unavailable, draft, isValid])

  if (locked && !draft) return null
  return (
    <div className="grid min-w-0 gap-2">
      {!locked && <>
        <InteractiveSelect label={workshop.selectComponent} value={draft ? componentKey(draft) : fallbackComponent}
          options={options} onChange={pickComponent} />
        {!compatible.length && <p className="text-xs text-muted-foreground">{workshop.noMatchingComponent}</p>}
      </>}
      {draft && selected ? (
        <>
          {!supportsTemplate && <p role="alert" className="text-xs text-destructive">{workshop.incompatibleTemplate}</p>}
          <InteractionParameterForm key={componentKey(selected)} definition={selected} value={draft.config} rows={locked}
            onChange={(config) => setDraft({ ...draft, config })} />
          {(selected.authoring.choiceSlots.length > 0 || Boolean(issues?.size)) && (
            <fieldset className="grid min-w-0 gap-2 border-t pt-2">
              <legend className="text-xs text-muted-foreground">{workshop.choiceSlots}</legend>
              {selected.authoring.choiceSlots.map(({ id, label }) => {
                const binding = bindingEdge(draft.slotBindings, id)
                const issue = issues?.get(id)
                const pendingFollowUp = allowsFollowUpDraft && issue === 'requiresFollowUp'
                return (
                  <div key={id} className="grid gap-1 text-xs">
                    <span>{label}</span>
                    <InteractiveSelect label={label} value={binding ?? null} placeholder={labels.target}
                      invalid={Boolean(issue) && !pendingFollowUp} options={choices.map((edge) => ({ value: edge.id, label: edge.label || edge.id }))}
                      onChange={(edgeId) => setDraft({ ...draft, slotBindings: { ...draft.slotBindings, [id]: edgeId } })} />
                    {pendingFollowUp ? <p className="text-muted-foreground">{workshop.followUpAfterSave}</p>
                      : issue && <p className="text-destructive">{workshop.bindingIssues[issue]}</p>}
                  </div>
                )
              })}
              {Array.from(issues ?? []).filter(([, issue]) => issue === 'undeclared').map(([id]) => (
                <div key={id} className="text-xs text-destructive">
                  <p>{id} · {workshop.bindingIssues.undeclared}</p>
                  <Button type="button" variant="ghost" size="xs" onClick={() => {
                    const slotBindings = { ...draft.slotBindings }
                    delete slotBindings[id]
                    setDraft({ ...draft, slotBindings })
                  }}>{workshop.clearBinding}</Button>
                </div>
              ))}
            </fieldset>
          )}
        </>
      ) : locked && draft ? (
        <>
          <p role="alert" className="text-xs text-destructive">{workshop.unavailable}</p>
          <LegacyComponentForm choices={choices} value={draft} onChange={onChange} locked
            onDraftChange={onDraftChange} />
        </>
      ) : draft?.slotBindings ? (
        <p role="alert" className="text-xs text-destructive">{workshop.unavailable}</p>
      ) : (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">{workshop.legacy}</summary>
          <div className="mt-2">
            <LegacyComponentForm key={JSON.stringify(draft)} choices={choices} value={draft} onChange={onChange} />
          </div>
        </details>
      )}
      {!reportDraft && (selected || (!draft && value)) && (
        <div className="flex justify-end">
          <Button type="button" variant="outline" size="xs" disabled={!isValid}
            onClick={() => onChange(draft)}>
            {draft ? labels.savePlugin : labels.removePlugin}
          </Button>
        </div>
      )}
    </div>
  )
}

function CatalogPluginSettings(props: SettingsProps) {
  const { request, retry } = useInteractionComponents()
  const labels = useInteractionWorkshopLabels()
  const { locked, onDraftChange } = props
  const loading = request.status === 'loading'
  useEffect(() => {
    if (locked && loading) onDraftChange?.(undefined, false)
  }, [locked, loading, onDraftChange])
  if (loading) return <p role="status" className="text-xs">{labels.loading}</p>
  return (
    <>
      {request.status === 'failed' && (
        <div className="flex items-center justify-between gap-2">
          <p role="alert" className="text-xs text-destructive">{labels.catalogFailed}</p>
          <Button variant="ghost" size="xs" onClick={retry}>{labels.retry}</Button>
        </div>
      )}
      <CatalogComponentForm key={JSON.stringify(props.value)} {...props}
        components={request.status === 'ready' ? request.components : []} />
    </>
  )
}

export function InteractivePluginSettings(props: SettingsProps) {
  const { definition, value, locked } = props
  if (definition || (locked && !value)) {
    const key = JSON.stringify([definition && componentKey(definition), value])
    return <CatalogComponentForm key={key} {...props} locked components={[]} />
  }
  return <CatalogPluginSettings {...props} />
}
