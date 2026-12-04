import { CaretRight, Trash, WarningCircle } from '@phosphor-icons/react'
import { useEffect, useId, useMemo, useState } from 'react'
import { InteractivePluginRefSchema, type InteractivePathBinding, type InteractivePluginRef, type InteractiveTemplate } from '@dreamloom/script-core'
import { migrateInteractionConfig, validateInteractionConfig, type InteractionComponentDefinition } from '@dreamloom/wrangler-player'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { InteractionParameterForm } from './InteractionParameterForm.js'
import { AudioField } from './InteractiveFollowUpEditor.js'
import { InteractiveEffectsEditor, type InteractiveVariableGroups } from './InteractiveRules.js'
import { InteractiveSelect } from './InteractiveSelect.js'
import {
  bindingEdge, listInteractionPaths, normalizeInteractionPathBindings, validateInteractionBindings,
  validateInteractionPathBindings, type InteractionChoice,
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
  variables?: InteractiveVariableGroups
  readOnlyVariableIds?: ReadonlySet<string>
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
  const previousPaths = previousRelease?.pathBindings
  const paths = authoring.interactionPaths
  const pathBindings = paths && normalizeInteractionPathBindings(paths, previousPaths)
  return {
    id, version,
    config: migrateInteractionConfig(definition, previousRelease?.config),
    ...(authoring.choiceSlots.length > 0 && { slotBindings }),
    ...(pathBindings && { pathBindings }),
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
  choices, template, value, onChange, definition, locked, onDraftChange, components, variables, readOnlyVariableIds,
}: SettingsProps & {
  components: readonly InteractionComponentDefinition[]
}) {
  const labels = useInteractiveLabels()
  const workshop = useInteractionWorkshopLabels()
  const [draft, setDraft] = useState(() => definition && (!value || componentKey(value) !== componentKey(definition))
    ? createInteractivePluginDraft(definition, value) : value)
  const pathPanelPrefix = useId()
  const [openPath, setOpenPath] = useState<string | null>()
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

  const paths = selected?.authoring.interactionPaths
  const normalizedDraft = useMemo(() => {
    if (!draft || !paths) return draft
    const pathBindings = normalizeInteractionPathBindings(paths, draft.pathBindings, true)
    return pathBindings ? { ...draft, pathBindings } : draft
  }, [draft, paths])
  const pathBindings = normalizedDraft?.pathBindings
  const rows = useMemo(() => listInteractionPaths(paths ?? [], { bindings: pathBindings }), [paths, pathBindings])
  const expandedPath = openPath === undefined ? rows[0]?.path : openPath
  const issues = selected && validateInteractionBindings(selected.authoring.choiceSlots, draft?.slotBindings, choices)
  const pathIssues = paths && validateInteractionPathBindings(paths, pathBindings, choices)
  // The node editor saves the binding before its follow-up can be authored on the edge.
  const allowsFollowUpDraft = locked && template === 'choice-with-follow-up'
  const blockingIssue = Array.from(issues?.values() ?? []).some((issue) =>
    !allowsFollowUpDraft || issue !== 'requiresFollowUp')
  const isValid = !draft || Boolean(selected && supportsTemplate && !blockingIssue && !pathIssues?.size
    && validateInteractionConfig(selected, draft.config).length === 0)
  const reportDraft = locked && onDraftChange
  const unavailable = Boolean(draft && !selected)
  useEffect(() => {
    if (reportDraft && !unavailable) reportDraft(normalizedDraft, isValid)
  }, [reportDraft, unavailable, normalizedDraft, isValid])

  function updatePath(path: string, patch: InteractivePathBinding) {
    setDraft((current) => current && ({
      ...current,
      pathBindings: { ...current.pathBindings, [path]: { ...pathBindings?.[path], ...current.pathBindings?.[path], ...patch } },
    }))
  }

  function addResponse(path: string) {
    setDraft((current) => {
      if (!current) return current
      const binding = current.pathBindings?.[path]
      const responses = binding?.responses ?? []
      const used = new Set(responses.map(({ id }) => id))
      let index = 1
      while (used.has(`response-${index}`)) index += 1
      const id = `response-${index}`
      const label = `${labels.response} ${responses.length + 1}`
      return {
        ...current,
        pathBindings: {
          ...current.pathBindings,
          [path]: { ...binding, responses: [...responses, { id, label }] },
          [`${path}/${id}`]: { label },
        },
      }
    })
  }

  function updateResponseLabel(path: string, responseId: string, label: string) {
    setDraft((current) => {
      if (!current) return current
      const binding = current.pathBindings?.[path]
      const responses = binding?.responses
      if (!responses) return current
      return {
        ...current,
        pathBindings: {
          ...current.pathBindings,
          [path]: {
            ...binding,
            responses: responses.map((response) => response.id === responseId ? { ...response, label } : response),
          },
          [`${path}/${responseId}`]: { ...current.pathBindings?.[`${path}/${responseId}`], label },
        },
      }
    })
  }

  function removeResponse(path: string, responseId: string) {
    setDraft((current) => {
      if (!current) return current
      const binding = current.pathBindings?.[path]
      if (!binding?.responses) return current
      const pathBindings = {
        ...current.pathBindings,
        [path]: {
          ...binding,
          responses: binding.responses.filter(({ id }) => id !== responseId),
        },
      }
      delete pathBindings[`${path}/${responseId}`]
      return { ...current, pathBindings }
    })
  }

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
          {paths && (
            <fieldset className="grid min-w-0 gap-2 border-t pt-2">
              <legend className="text-xs text-muted-foreground">{workshop.pathBindings}</legend>
              <p className="text-xs text-muted-foreground">{workshop.pathBindingsHint}</p>
              {rows.map(({ path, label, leaf, depth, dynamic }) => {
                const binding = pathBindings?.[path]
                const issue = pathIssues?.get(path)
                const expanded = path === expandedPath
                const panelId = `${pathPanelPrefix}-${path}`
                const marginInlineStart = Math.min(depth, 3) * 8
                const hidden = locked && !expanded
                const responses = binding?.responses ?? []
                const editor = (
                  <fieldset key={path} id={panelId} aria-label={label} hidden={hidden}
                    className={cn('min-w-0 gap-2 p-2', !hidden && 'grid', locked ? 'border-t' : 'rounded-md border')}
                    style={locked ? undefined : { marginInlineStart }}>
                    {!locked && <legend className="px-1 text-xs font-medium">{label}</legend>}
                    {leaf && <InteractiveSelect label={label} value={binding?.edgeId ?? null} placeholder={labels.target}
                      invalid={Boolean(issue)} options={choices.filter((edge) => !edge.followUp || edge.id === binding?.edgeId)
                        .map((edge) => ({ value: edge.id, label: edge.label || edge.id }))}
                      onChange={(edgeId) => updatePath(path, { edgeId })} />}
                    {issue && <p id={`${panelId}-issue`} className="text-xs text-destructive">{workshop.bindingIssues[issue]}</p>}
                    {issue === 'internalEdge' && <Button type="button" variant="ghost" size="xs"
                      onClick={() => updatePath(path, { edgeId: undefined })}>{workshop.clearBinding}</Button>}
                    <AudioField label={workshop.pathAudio} audioRef={binding?.audioRef}
                      onChange={(audioRef) => updatePath(path, { audioRef })} />
                    {variables && <InteractiveEffectsEditor variables={variables} readOnlyVariableIds={readOnlyVariableIds}
                      effects={binding?.onSelectEffects ?? []} onChange={(onSelectEffects) => updatePath(path, { onSelectEffects })} />}
                    {dynamic && (
                      <div className="grid gap-2 border-t pt-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium">{labels.response}</span>
                          <Button type="button" variant="outline" size="xs" disabled={responses.length >= 4}
                            onClick={() => addResponse(path)}>{labels.addResponse}</Button>
                        </div>
                        <p className="text-xs text-muted-foreground">{workshop.dynamicResponsesHint}</p>
                        {responses.length === 0 && (
                          <p className="text-xs text-destructive">{workshop.bindingIssues.noResponses}</p>
                        )}
                        {responses.map((response, index) => (
                          <div key={response.id} role="group" aria-label={`${labels.response} ${index + 1}`}
                            className="grid gap-1">
                            <div className="flex items-center gap-1">
                              <Input aria-label={`${labels.response} ${index + 1} 文案`}
                                value={response.label} maxLength={40}
                                onChange={(event) => updateResponseLabel(path, response.id, event.currentTarget.value)} />
                              <Button type="button" variant="ghost" size="icon-sm"
                                aria-label={`${labels.removeResponse} ${index + 1}`}
                                disabled={responses.length === 1}
                                onClick={() => removeResponse(path, response.id)}>
                                <Trash aria-hidden="true" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </fieldset>
                )
                if (!locked) return editor
                return (
                  <div key={path} data-interaction-path={path} className="min-w-0 rounded-md border"
                    style={{ marginInlineStart }}>
                    <Button type="button" variant="ghost" size="sm" aria-expanded={expanded} aria-controls={panelId}
                      aria-describedby={issue ? `${panelId}-issue` : undefined}
                      className="h-auto min-h-8 w-full justify-start gap-2 whitespace-normal px-2 text-start"
                      onClick={() => setOpenPath(expanded ? null : path)}>
                      <CaretRight aria-hidden="true" className={cn('size-3 text-muted-foreground transition-transform',
                        expanded && 'rotate-90')} />
                      <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
                      {issue && <WarningCircle aria-hidden="true" className="size-4 text-destructive" />}
                    </Button>
                    {editor}
                  </div>
                )
              })}
              {Array.from(pathIssues ?? []).filter(([, issue]) => issue === 'undeclared').map(([path]) => (
                <div key={path} className="text-xs text-destructive">
                  <p>{path} · {workshop.bindingIssues.undeclared}</p>
                  <Button type="button" variant="ghost" size="xs" onClick={() => {
                    const remaining = { ...draft.pathBindings }
                    delete remaining[path]
                    setDraft({ ...draft, pathBindings: remaining })
                  }}>{workshop.clearBinding}</Button>
                </div>
              ))}
            </fieldset>
          )}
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
      ) : draft?.slotBindings || draft?.pathBindings ? (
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
            onClick={() => onChange(normalizedDraft)}>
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
