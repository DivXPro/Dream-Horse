import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createId, type InteractiveChallenge, type InteractiveDrawChallenge, type InteractiveResultRef, type InteractiveUnlockChallenge } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InteractiveEffectsEditor, type InteractiveVariableGroups } from './InteractiveRules.js'
import { InteractiveSelect } from './InteractiveSelect.js'
import { useInteractiveLabels } from './interactive-labels.js'

export type RenderResultTarget = (result: InteractiveResultRef, edgeId: string | undefined) => ReactNode

const maxDrawWeight = 0xffff_ffff

export function InteractivePasswordField({ digits, onSave }: {
  digits?: number
  onSave: (password: Pick<InteractiveUnlockChallenge, 'answerHash' | 'digits'>) => void
}) {
  const labels = useInteractiveLabels()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const latestSave = useRef(onSave)
  const request = useRef<AbortController>(null)
  const errorId = useId()

  useLayoutEffect(() => { latestSave.current = onSave }, [onSave])
  useLayoutEffect(() => () => request.current?.abort(), [])

  async function savePassword() {
    const field = input.current
    if (!field || request.current) return
    const value = field.value
    if (!/^[0-9]{1,12}$/.test(value)) {
      setError(labels.invalidPassword)
      return
    }
    const controller = new AbortController()
    request.current = controller
    setSaving(true)
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
      if (controller.signal.aborted) return
      const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
      field.value = ''
      latestSave.current({ answerHash: `sha256:${hex}`, digits: value.length })
    } catch {
      if (!controller.signal.aborted) setError(labels.passwordUnavailable)
    } finally {
      request.current = null
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  return (
    <form className="grid gap-1.5" onSubmit={(event) => {
      event.preventDefault()
      void savePassword()
    }}>
      <label className="grid gap-1 text-xs font-medium">
        {labels.password}
        <Input ref={input} type="password" inputMode="numeric" autoComplete="off" readOnly={saving}
          aria-invalid={Boolean(error) || undefined} aria-describedby={error ? errorId : undefined}
          onChange={() => setError('')} />
      </label>
      {digits !== undefined && <p className="text-xs text-muted-foreground">{labels.passwordSaved.replace('{digits}', String(digits))}</p>}
      {error && <p id={errorId} role="alert" className="text-xs text-destructive">{error}</p>}
      <Button type="submit" variant="outline" size="xs" className="justify-self-start" disabled={saving}>{labels.savePassword}</Button>
    </form>
  )
}

function NameField({ label, value, onChange }: { label: string; value: string; onChange: (name: string) => void }) {
  return (
    <label className="grid gap-1 text-xs font-medium">
      {label}
      <Input key={value} defaultValue={value} onBlur={(event) => {
        const name = event.currentTarget.value.trim()
        event.currentTarget.value = name || value
        if (name && name !== value) onChange(name)
      }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }} />
    </label>
  )
}

type NumberFieldProps = {
  label: string
  value: number | undefined
  min: number
  max: number
  seconds?: boolean
  error: string
  validate?: (value: number) => boolean
} & (
  | { optional: true; onChange: (value: number | undefined) => void }
  | { optional?: false; onChange: (value: number) => void }
)

function NumberField({ label, value, min, max, seconds, optional, error, validate, onChange }: NumberFieldProps) {
  const [invalid, setInvalid] = useState(false)
  const errorId = useId()
  const scale = seconds ? 1000 : 1
  return (
    <div className="grid gap-1">
      <label className="grid gap-1 text-xs font-medium">
        {label}
        <Input key={value} type="number" inputMode={seconds ? 'decimal' : 'numeric'}
          min={min / scale} max={max / scale} step={seconds ? 'any' : 1}
          defaultValue={value === undefined ? '' : value / scale}
          aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined}
          onChange={() => setInvalid(false)} onBlur={(event) => {
            const field = event.currentTarget
            if (optional && field.value === '' && !field.validity.badInput) {
              setInvalid(false)
              if (value !== undefined) onChange(undefined)
              return
            }
            const raw = field.valueAsNumber
            const next = seconds ? Math.round(raw * scale) : raw
            const valid = Number.isSafeInteger(next) && raw >= min / scale && raw <= max / scale
              && (!validate || validate(next))
            setInvalid(!valid)
            if (!valid) return
            field.value = String(next / scale)
            if (next !== value) onChange(next)
          }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
      </label>
      {invalid && <p id={errorId} role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

type ResultEditorProps = {
  variables: InteractiveVariableGroups
  readOnlyVariableIds: ReadonlySet<string>
  renderTarget: RenderResultTarget
}

function UnlockSettings({ value, onChange, variables, readOnlyVariableIds, renderTarget }: ResultEditorProps & {
  value: InteractiveUnlockChallenge
  onChange: (challenge: InteractiveUnlockChallenge) => void
}) {
  const labels = useInteractiveLabels()
  const results = [
    { field: 'successEffects', label: labels.unlockSuccess, target: { kind: 'unlock-success' }, edgeId: value.successResultEdgeId },
    { field: 'failureEffects', label: labels.unlockFailure },
    { field: 'lockedEffects', label: labels.unlockLocked, target: { kind: 'unlock-locked' }, edgeId: value.lockedResultEdgeId },
  ] as const
  return (
    <>
      <InteractivePasswordField digits={value.digits} onSave={(password) => onChange({ ...value, ...password })} />
      <NumberField label={labels.maxAttempts} value={value.maxAttempts} min={1} max={10}
        error={labels.invalidAttempts} onChange={(maxAttempts) => onChange({ ...value, maxAttempts })} />
      {results.map(({ field, label, ...route }) => (
        <fieldset key={field} className="grid min-w-0 gap-2 rounded-lg border p-2">
          <legend className="px-1 text-xs font-medium">{label}</legend>
          <InteractiveEffectsEditor variables={variables} readOnlyVariableIds={readOnlyVariableIds}
            effects={value[field] ?? []} onChange={(effects) => {
              if (field === 'successEffects') onChange({ ...value, successEffects: effects })
              else onChange({ ...value, [field]: effects.length ? effects : undefined })
            }} />
          {'target' in route && renderTarget(route.target, route.edgeId)}
        </fieldset>
      ))}
    </>
  )
}

function DrawSettings({ value, onChange, variables, readOnlyVariableIds, renderTarget }: ResultEditorProps & {
  value: InteractiveDrawChallenge
  onChange: (challenge: InteractiveDrawChallenge) => void
}) {
  const labels = useInteractiveLabels()
  const [invalidRemoval, setInvalidRemoval] = useState(false)
  const total = value.outcomes.reduce((sum, { weight }) => sum + weight, 0)
  const pity = value.pity
  const counters = [...variables.global, ...variables.local].filter(({ type, initial }) => type === 'integer' && initial >= 0)
  const missingCounter = pity && !counters.some(({ id }) => id === pity.variableId)
  const missingOutcome = pity && !value.outcomes.some(({ id }) => id === pity.outcomeId)
  const outcomeOptions = value.outcomes.map(({ id, label }) => ({ value: id, label }))

  function updateOutcome(next: InteractiveDrawChallenge['outcomes'][number]) {
    setInvalidRemoval(false)
    onChange({ ...value, outcomes: value.outcomes.map((outcome) => outcome.id === next.id ? next : outcome) })
  }

  function removeOutcome(id: string) {
    const outcomes = value.outcomes.filter((outcome) => outcome.id !== id)
    if (!outcomes.some(({ weight }) => weight > 0)) {
      setInvalidRemoval(true)
      return
    }
    setInvalidRemoval(false)
    const updatedPity = pity?.outcomeId === id ? { ...pity, outcomeId: outcomes[0]!.id } : pity
    onChange({ ...value, outcomes, pity: updatedPity })
  }

  return (
    <>
      {value.outcomes.map((outcome) => (
        <fieldset key={outcome.id} className="grid min-w-0 gap-2 rounded-lg border p-2">
          <legend className="px-1 text-xs font-medium">{outcome.label}</legend>
          <NameField label={labels.outcomeName} value={outcome.label} onChange={(label) => updateOutcome({ ...outcome, label })} />
          <NumberField label={labels.weight} value={outcome.weight} min={0} max={maxDrawWeight}
            validate={(weight) => total - outcome.weight + weight > 0 && total - outcome.weight + weight <= maxDrawWeight}
            error={labels.invalidDrawWeight} onChange={(weight) => updateOutcome({ ...outcome, weight })} />
          <InteractiveEffectsEditor variables={variables} readOnlyVariableIds={readOnlyVariableIds}
            effects={outcome.effects ?? []} onChange={(effects) => updateOutcome({ ...outcome, effects })} />
          {renderTarget({ kind: 'draw', outcomeId: outcome.id }, outcome.resultEdgeId)}
          <Button type="button" variant="ghost" size="xs" className="justify-self-end" disabled={value.outcomes.length === 1}
            onClick={() => removeOutcome(outcome.id)}>{labels.removeOutcome}</Button>
        </fieldset>
      ))}
      {invalidRemoval && <p role="alert" className="text-xs text-destructive">{labels.invalidDrawWeight}</p>}
      <Button type="button" size="xs" variant="outline" className="justify-self-start" onClick={() => {
        setInvalidRemoval(false)
        const outcome = { id: createId('outcome'), label: `${labels.outcome} ${value.outcomes.length + 1}`, weight: total < maxDrawWeight ? 1 : 0 }
        onChange({ ...value, outcomes: [...value.outcomes, outcome] })
      }}>{labels.addOutcome}</Button>
      <fieldset className="grid min-w-0 gap-2 rounded-lg border p-2">
        <legend className="px-1 text-xs font-medium">{labels.pity}</legend>
        {pity ? (
          <>
            <div className="grid gap-1 text-xs font-medium">
              {labels.pityVariable}
              <InteractiveSelect label={labels.pityVariable} value={pity.variableId} invalid={Boolean(missingCounter)}
                options={[
                  ...(missingCounter ? [{ value: pity.variableId, label: labels.missingPityVariable }] : []),
                  ...counters.map(({ id, name }) => ({ value: id, label: name })),
                ]} onChange={(variableId) => onChange({ ...value, pity: { ...pity, variableId } })} />
              {missingCounter && <p role="alert" className="text-destructive">{labels.missingPityVariable}</p>}
            </div>
            <div className="grid gap-1 text-xs font-medium">
              {labels.pityOutcome}
              <InteractiveSelect label={labels.pityOutcome} value={pity.outcomeId} invalid={Boolean(missingOutcome)}
                options={[
                  ...(missingOutcome ? [{ value: pity.outcomeId, label: labels.missingResult }] : []), ...outcomeOptions,
                ]} onChange={(outcomeId) => onChange({ ...value, pity: { ...pity, outcomeId } })} />
            </div>
            <NumberField label={labels.afterMisses} value={pity.afterMisses} min={1} max={Number.MAX_SAFE_INTEGER}
              error={labels.invalidAfterMisses} onChange={(afterMisses) => onChange({ ...value, pity: { ...pity, afterMisses } })} />
            <Button type="button" size="xs" variant="ghost" className="justify-self-start"
              onClick={() => onChange({ ...value, pity: undefined })}>{labels.removePity}</Button>
          </>
        ) : (
          <>
            <Button type="button" size="xs" variant="outline" className="justify-self-start" disabled={counters.length === 0}
              onClick={() => onChange({ ...value, pity: { variableId: counters[0]!.id, afterMisses: 5, outcomeId: value.outcomes[0]!.id } })}>
              {labels.addPity}
            </Button>
            {counters.length === 0 && <p className="text-xs text-muted-foreground">{labels.noPityVariable}</p>}
          </>
        )}
      </fieldset>
    </>
  )
}

export function InteractiveChallengeEditor({ value, onChange, ...resultEditors }: ResultEditorProps & {
  value: InteractiveChallenge
  onChange: (challenge: InteractiveChallenge) => void
}) {
  const labels = useInteractiveLabels()
  return (
    <div className="grid min-w-0 gap-2">
      <NameField label={labels.challengeName} value={value.label} onChange={(label) => onChange({ ...value, label })} />
      <NumberField label={labels.challengeStart} value={value.openAtMs} min={0} max={Number.MAX_SAFE_INTEGER} seconds
        validate={(time) => value.closeAtMs === undefined || time < value.closeAtMs}
        error={labels.invalidChallengeTime} onChange={(openAtMs) => onChange({ ...value, openAtMs })} />
      <NumberField label={labels.challengeClose} value={value.closeAtMs} min={1} max={Number.MAX_SAFE_INTEGER} seconds optional
        validate={(time) => time > value.openAtMs}
        error={labels.invalidChallengeTime} onChange={(closeAtMs) => onChange({ ...value, closeAtMs })} />
      <NumberField label={labels.challengeTimeout} value={value.timeoutMs} min={1000} max={600000} seconds optional
        error={labels.invalidChallengeTimeout} onChange={(timeoutMs) => onChange({ ...value, timeoutMs })} />
      {value.kind === 'unlock'
        ? <UnlockSettings value={value} onChange={onChange} {...resultEditors} />
        : <DrawSettings value={value} onChange={onChange} {...resultEditors} />}
    </div>
  )
}
