import { useState } from 'react'
import { InteractivePluginRefSchema, type InteractivePluginRef, type InteractiveTemplate } from '@dreamloom/script-core'
import { migrateInteractionConfig, validateInteractionConfig, type InteractionComponentDefinition } from '@dreamloom/wrangler-player'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { InteractionParameterForm } from './InteractionParameterForm.js'
import { InteractiveSelect } from './InteractiveSelect.js'
import { bindingEdge, validateInteractionBindings, type InteractionChoice } from './interaction-bindings.js'
import { useInteractionComponents } from './interaction-catalog.js'
import { useInteractionWorkshopLabels } from './interaction-workshop-labels.js'
import { useInteractiveLabels } from './interactive-labels.js'

type SettingsProps = {
  choices: readonly InteractionChoice[]
  template: InteractiveTemplate | undefined
  value: InteractivePluginRef | undefined
  onChange: (value: InteractivePluginRef | undefined) => void
}

const componentKey = ({ id, version }: { id: string; version: string }) => `${id}@${version}`
const fallbackComponent = 'default'

function LegacyComponentForm({ choices, value, onChange }: Omit<SettingsProps, 'template'>) {
  const labels = useInteractiveLabels()
  const [invalid, setInvalid] = useState(false)
  return (
    <form key={JSON.stringify(value)} className="grid min-w-0 gap-2" onChange={() => setInvalid(false)}
      onSubmit={(event) => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        try {
          const config: unknown = JSON.parse(String(fields.get('config')))
          const parsed = InteractivePluginRefSchema.safeParse({
            id: String(fields.get('id')).trim(),
            version: String(fields.get('version')).trim(),
            config,
          })
          if (parsed.success) {
            setInvalid(false)
            onChange(parsed.data)
            return
          }
        } catch {
          setInvalid(true)
          return
        }
        setInvalid(true)
      }}>
      <label className="grid gap-1 text-xs font-medium">
        {labels.pluginId}
        <Input name="id" required defaultValue={value?.id ?? ''} spellCheck={false} />
      </label>
      <label className="grid gap-1 text-xs font-medium">
        {labels.pluginVersion}
        <Input name="version" required defaultValue={value?.version ?? '1.0.0'} spellCheck={false} />
      </label>
      <label className="grid gap-1 text-xs font-medium">
        {labels.pluginConfig}
        <Textarea className="font-mono text-xs" name="config" rows={4}
          defaultValue={JSON.stringify(value?.config ?? {}, null, 2)} spellCheck={false} />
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
      {invalid && <p role="alert" className="text-xs text-destructive">{labels.invalidPluginConfig}</p>}
      <div className="flex flex-wrap justify-end gap-1">
        {value && <Button type="button" variant="ghost" size="xs" onClick={() => {
          setInvalid(false)
          onChange(undefined)
        }}>{labels.removePlugin}</Button>}
        <Button type="submit" variant="outline" size="xs">{labels.savePlugin}</Button>
      </div>
    </form>
  )
}

function CatalogComponentForm({ choices, template, value, onChange, components }: SettingsProps & {
  components: readonly InteractionComponentDefinition[]
}) {
  const labels = useInteractiveLabels()
  const workshop = useInteractionWorkshopLabels()
  const [draft, setDraft] = useState(value)
  const selected = draft && components.find((item) => componentKey(item) === componentKey(draft))
  const compatible = components.filter(({ authoring }) => template !== undefined && authoring.templates.includes(template))
  const supportsTemplate = selected && compatible.includes(selected)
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
    const previous = draft ?? value
    const slotBindings = Object.fromEntries(next.authoring.choiceSlots.flatMap(({ id }) => {
      const edge = bindingEdge(previous?.slotBindings, id)
      return edge === undefined ? [] : [[id, edge]]
    }))
    setDraft({
      id: next.id, version: next.version,
      config: migrateInteractionConfig(next, previous?.id === next.id ? previous.config : undefined),
      ...(next.authoring.choiceSlots.length > 0 && { slotBindings }),
    })
  }

  const issues = selected && validateInteractionBindings(selected.authoring.choiceSlots, draft?.slotBindings, choices)
  const canSave = draft && selected
    ? supportsTemplate && issues?.size === 0 && validateInteractionConfig(selected, draft.config).length === 0
    : !draft && Boolean(value)

  return (
    <div className="grid min-w-0 gap-2">
      <InteractiveSelect label={workshop.selectComponent} value={draft ? componentKey(draft) : fallbackComponent}
        options={options} onChange={pickComponent} />
      {!compatible.length && <p className="text-xs text-muted-foreground">{workshop.noMatchingComponent}</p>}
      {draft && selected ? (
        <>
          {!supportsTemplate && <p role="alert" className="text-xs text-destructive">{workshop.incompatibleTemplate}</p>}
          <InteractionParameterForm key={componentKey(selected)} definition={selected} value={draft.config}
            onChange={(config) => setDraft({ ...draft, config })} />
          {(selected.authoring.choiceSlots.length > 0 || Boolean(issues?.size)) && (
            <fieldset className="grid min-w-0 gap-2 border-t pt-2">
              <legend className="text-xs text-muted-foreground">{workshop.choiceSlots}</legend>
              {selected.authoring.choiceSlots.map(({ id, label }) => {
                const binding = bindingEdge(draft.slotBindings, id)
                const issue = issues?.get(id)
                return (
                  <div key={id} className="grid gap-1 text-xs">
                    <span>{label}</span>
                    <InteractiveSelect label={label} value={binding ?? null} placeholder={labels.target}
                      invalid={Boolean(issue)} options={choices.map((edge) => ({ value: edge.id, label: edge.label || edge.id }))}
                      onChange={(edgeId) => setDraft({ ...draft, slotBindings: { ...draft.slotBindings, [id]: edgeId } })} />
                    {issue && <p className="text-destructive">{workshop.bindingIssues[issue]}</p>}
                  </div>
                )
              })}
              {Array.from(issues ?? []).filter(([, issue]) => issue === 'undeclared').map(([id]) => (
                <div key={id} className="text-xs text-destructive">
                  <p>{id} · {workshop.bindingIssues.undeclared}</p>
                  <Button variant="ghost" size="xs" onClick={() => {
                    const slotBindings = { ...draft.slotBindings }
                    delete slotBindings[id]
                    setDraft({ ...draft, slotBindings })
                  }}>{workshop.clearBinding}</Button>
                </div>
              ))}
            </fieldset>
          )}
        </>
      ) : draft?.slotBindings ? (
        <p role="alert" className="text-xs text-destructive">{workshop.unavailable}</p>
      ) : (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">{workshop.legacy}</summary>
          <div className="mt-2">
            <LegacyComponentForm choices={choices} value={draft} onChange={onChange} />
          </div>
        </details>
      )}
      {(selected || (!draft && value)) && (
        <div className="flex justify-end">
          <Button variant="outline" size="xs" disabled={!canSave} onClick={() => onChange(draft)}>
            {draft ? labels.savePlugin : labels.removePlugin}
          </Button>
        </div>
      )}
    </div>
  )
}

export function InteractivePluginSettings(props: SettingsProps) {
  const { request, retry } = useInteractionComponents()
  const labels = useInteractionWorkshopLabels()
  if (request.status === 'loading') return <p role="status" className="text-xs">{labels.loading}</p>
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
