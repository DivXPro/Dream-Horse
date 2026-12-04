import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createId, type InteractiveChallenge, type InteractiveDrawChallenge, type InteractiveResultRef, type InteractiveUnlockChallenge } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { ImageAssetPicker } from '../components/ImageEditReferences.js'
import { ImageSourceMenu } from '../components/ImageSourceMenu.js'
import type { ImageReferenceTarget } from '../imagegen/reference-catalog.js'
import { useAppRuntime } from '../runtime.js'
import { InteractiveEffectsEditor, type InteractiveVariableGroups } from './InteractiveRules.js'
import { InteractiveSelect } from './InteractiveSelect.js'
import { useInteractiveLabels } from './interactive-labels.js'
import { interactiveVideoUrl } from './interactive-video-source.js'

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

function OutcomeImageField({ name, imageRef, onChange }: {
  name: string
  imageRef: string | undefined
  onChange: (imageRef: string | undefined) => void
}) {
  const labels = useInteractiveLabels()
  const runtime = useAppRuntime()
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const [uploading, setUploading] = useState(false)
  const request = useRef<AbortController>(null)
  const latestChange = useRef(onChange)
  const target = useMemo<ImageReferenceTarget>(() => ({ kind: 'library', assetId: imageRef ?? '' }), [imageRef])
  useLayoutEffect(() => { latestChange.current = onChange }, [onChange])
  useLayoutEffect(() => () => request.current?.abort(), [])

  async function upload(file: File) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setFailed(false)
    setUploading(true)
    try {
      const { assetId } = await runtime.assetStore.upload(file, 'production_image')
      if (!controller.signal.aborted) latestChange.current(assetId)
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setUploading(false)
      }
    }
  }

  return (
    <div className="grid gap-1 text-xs">
      <span className="font-medium">{labels.outcomeImage}</span>
      <div className="flex items-center gap-2">
        {imageRef && <img src={interactiveVideoUrl(imageRef, runtime.assetStore)} alt={`${name} · ${labels.outcomeImage}`}
          className="size-12 rounded border object-contain" />}
        <ImageSourceMenu disabled={uploading} allowAnyImage
          trigger={<Button type="button" variant="outline" size="xs">
            {imageRef ? labels.replaceOutcomeImage : labels.chooseOutcomeImage}
          </Button>}
          onSelectResources={() => { setFailed(false); setOpen(true) }}
          onSelectFiles={([file]) => { if (file) void upload(file) }} />
        {imageRef && <Button type="button" variant="ghost" size="xs" disabled={uploading} onClick={() => onChange(undefined)}>
          {labels.removeOutcomeImage}
        </Button>}
      </div>
      {failed && <p role="alert" className="text-destructive">{labels.outcomeImageUploadFailed}</p>}
      {open && <ImageAssetPicker runtime={runtime} target={target} contextLabel={name} references={[]} limit={1}
        onConfirm={([image]) => {
          if (image) onChange(image.assetId)
          setOpen(false)
        }} onClose={() => setOpen(false)} />}
    </div>
  )
}

function DrawSettings({ value, onChange, variables, readOnlyVariableIds, renderTarget, maxDrawOutcomes }: ResultEditorProps & {
  value: InteractiveDrawChallenge
  onChange: (challenge: InteractiveDrawChallenge) => void
  maxDrawOutcomes: number | undefined
}) {
  const labels = useInteractiveLabels()
  const allowIncompleteId = useId()
  const [invalidRemoval, setInvalidRemoval] = useState(false)
  const total = value.outcomes.reduce((sum, { weight }) => sum + weight, 0)
  const pity = value.pity
  const counters = [...variables.global, ...variables.local].filter(({ type, initial }) => type === 'integer' && initial >= 0)
  const missingCounter = pity && !counters.some(({ id }) => id === pity.variableId)
  const missingOutcome = pity && !value.outcomes.some(({ id }) => id === pity.outcomeId)
  const outcomeOptions = value.outcomes.map(({ id, label }) => ({ value: id, label }))
  const fixed = value.fixedOutcomeId !== undefined
  const full = maxDrawOutcomes !== undefined && value.outcomes.length >= maxDrawOutcomes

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
    const fixedOutcomeId = value.fixedOutcomeId === id ? outcomes[0]!.id : value.fixedOutcomeId
    onChange({ ...value, outcomes, pity: updatedPity, fixedOutcomeId })
  }

  return (
    <>
      <label htmlFor={allowIncompleteId} className="flex items-center justify-between gap-2 text-xs font-medium">
        {labels.allowIncompleteDraw}
        <Switch id={allowIncompleteId} checked={value.allowIncomplete === true} onCheckedChange={(checked) => {
          if (checked) onChange({ ...value, allowIncomplete: true })
          else {
            const { closeAtMs: _close, timeoutMs: _timeout, incompleteResultEdgeId: _result, ...required } = value
            onChange({ ...required, allowIncomplete: false })
          }
        }} />
      </label>
      {value.allowIncomplete && <>
        <NumberField label={labels.challengeClose} value={value.closeAtMs} min={1} max={Number.MAX_SAFE_INTEGER} seconds optional
          validate={(time) => time > value.openAtMs}
          error={labels.invalidChallengeTime} onChange={(closeAtMs) => onChange({ ...value, closeAtMs })} />
        <NumberField label={labels.challengeTimeout} value={value.timeoutMs} min={1000} max={600000} seconds optional
          error={labels.invalidChallengeTimeout} onChange={(timeoutMs) => onChange({ ...value, timeoutMs })} />
        {renderTarget({ kind: 'draw-incomplete' }, value.incompleteResultEdgeId)}
      </>}
      <div className="grid gap-1 text-xs font-medium">
        {labels.drawMode}
        <InteractiveSelect label={labels.drawMode} value={fixed ? 'fixed' : 'random'}
          options={[{ value: 'random', label: labels.randomDraw }, { value: 'fixed', label: labels.fixedDraw }]}
          onChange={(mode) => {
            const { fixedOutcomeId, ...draw } = value
            const selected = fixedOutcomeId ?? draw.outcomes[0]?.id
            onChange({ ...draw, ...(mode === 'fixed' && selected !== undefined && { fixedOutcomeId: selected }) })
          }} />
      </div>
      {fixed && <div className="grid gap-1 text-xs font-medium">
        {labels.fixedOutcome}
        <InteractiveSelect label={labels.fixedOutcome} value={value.fixedOutcomeId ?? null}
          options={outcomeOptions} onChange={(fixedOutcomeId) => onChange({ ...value, fixedOutcomeId })} />
      </div>}
      {value.outcomes.map((outcome) => (
        <fieldset key={outcome.id} className="grid min-w-0 gap-2 rounded-lg border p-2">
          <legend className="px-1 text-xs font-medium">{outcome.label}</legend>
          <NameField label={labels.outcomeName} value={outcome.label} onChange={(label) => updateOutcome({ ...outcome, label })} />
          <OutcomeImageField name={outcome.label} imageRef={outcome.imageRef}
            onChange={(imageRef) => updateOutcome({ ...outcome, imageRef })} />
          {!fixed && <NumberField label={labels.weight} value={outcome.weight} min={0} max={maxDrawWeight}
            validate={(weight) => total - outcome.weight + weight > 0 && total - outcome.weight + weight <= maxDrawWeight}
            error={labels.invalidDrawWeight} onChange={(weight) => updateOutcome({ ...outcome, weight })} />}
          <InteractiveEffectsEditor variables={variables} readOnlyVariableIds={readOnlyVariableIds}
            effects={outcome.effects ?? []} onChange={(effects) => updateOutcome({ ...outcome, effects })} />
          {renderTarget({ kind: 'draw', outcomeId: outcome.id }, outcome.resultEdgeId)}
          <Button type="button" variant="ghost" size="xs" className="justify-self-end" disabled={value.outcomes.length === 1}
            onClick={() => removeOutcome(outcome.id)}>{labels.removeOutcome}</Button>
        </fieldset>
      ))}
      {invalidRemoval && <p role="alert" className="text-xs text-destructive">{labels.invalidDrawWeight}</p>}
      <Button type="button" size="xs" variant="outline" className="justify-self-start" disabled={full} onClick={() => {
        setInvalidRemoval(false)
        const outcome = { id: createId('outcome'), label: `${labels.outcome} ${value.outcomes.length + 1}`, weight: total < maxDrawWeight ? 1 : 0 }
        onChange({ ...value, outcomes: [...value.outcomes, outcome] })
      }}>{labels.addOutcome}</Button>
      {full && value.outcomes.length === maxDrawOutcomes && <p className="text-xs text-muted-foreground">
        {labels.drawOutcomeLimit.replace('{count}', String(maxDrawOutcomes))}
      </p>}
      {!fixed && <fieldset className="grid min-w-0 gap-2 rounded-lg border p-2">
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
      </fieldset>}
    </>
  )
}

export function InteractiveChallengeEditor({ value, onChange, maxDrawOutcomes, ...resultEditors }: ResultEditorProps & {
  value: InteractiveChallenge
  onChange: (challenge: InteractiveChallenge) => void
  maxDrawOutcomes?: number | undefined
}) {
  const labels = useInteractiveLabels()
  const usesCloseTime = value.kind === 'draw' && value.allowIncomplete === true
  return (
    <div className="grid min-w-0 gap-2">
      <NameField label={labels.challengeName} value={value.label} onChange={(label) => onChange({ ...value, label })} />
      <NumberField label={labels.challengeStart} value={value.openAtMs} min={0} max={Number.MAX_SAFE_INTEGER} seconds
        validate={(time) => !usesCloseTime || value.closeAtMs === undefined || time < value.closeAtMs}
        error={labels.invalidChallengeTime} onChange={(openAtMs) => {
          onChange({ ...value, openAtMs, ...(!usesCloseTime && { closeAtMs: undefined, timeoutMs: undefined }) })
        }} />
      {value.kind === 'unlock'
        ? <UnlockSettings value={value} onChange={onChange} {...resultEditors} />
        : <DrawSettings value={value} onChange={onChange} maxDrawOutcomes={maxDrawOutcomes} {...resultEditors} />}
    </div>
  )
}
