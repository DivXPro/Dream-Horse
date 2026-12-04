import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createId } from '@dreamloom/script-core'
import type { InteractiveFollowUp, InteractiveFollowUpOption, InteractiveVariable } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAppRuntime } from '../runtime.js'
import type { RenderResultTarget } from './InteractiveChallengeEditor.js'
import { InteractiveEffectsEditor } from './InteractiveRules.js'
import { InteractiveSelect } from './InteractiveSelect.js'
import { useInteractiveLabels } from './interactive-labels.js'

function AudioField({ label, audioRef, onChange }: {
  label: string
  audioRef: string | undefined
  onChange: (assetId: string | undefined) => void
}) {
  const { assetStore } = useAppRuntime()
  const labels = useInteractiveLabels()
  const id = useId()
  const latestChange = useRef(onChange)
  const request = useRef<AbortController | undefined>(undefined)
  const [status, setStatus] = useState<'idle' | 'uploading' | 'failed'>('idle')
  useLayoutEffect(() => { latestChange.current = onChange }, [onChange])
  useLayoutEffect(() => () => request.current?.abort(), [])

  async function upload(file: File) {
    const controller = new AbortController()
    request.current?.abort()
    request.current = controller
    setStatus('uploading')
    try {
      const { assetId } = await assetStore.upload(file, 'reference_audio')
      if (!controller.signal.aborted) {
        latestChange.current(assetId)
        setStatus('idle')
      }
    } catch {
      if (!controller.signal.aborted) setStatus('failed')
    }
  }

  return (
    <div className="grid min-w-0 gap-1 text-xs">
      <label htmlFor={id} className="font-medium">{label}</label>
      <Input id={id} type="file" accept="audio/*" disabled={status === 'uploading'} onChange={(event) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void upload(file)
      }} />
      {status === 'uploading' && <span role="status">{labels.uploadingAudio}</span>}
      {status === 'failed' && <span role="alert" className="text-destructive">{labels.audioUploadFailed}</span>}
      {audioRef && <div className="flex items-center justify-between gap-2 text-muted-foreground">
        <span>{labels.audioAttached}</span>
        <Button type="button" variant="ghost" size="xs" disabled={status === 'uploading'} onClick={() => onChange(undefined)}>
          {labels.removeAudio}
        </Button>
      </div>}
    </div>
  )
}

export function InteractiveFollowUpEditor({ edgeId, value, onChange, variables, readOnlyVariableIds, renderTarget }: {
  edgeId: string
  value: InteractiveFollowUp | undefined
  onChange: (value: InteractiveFollowUp | undefined) => void
  variables: { global: InteractiveVariable[]; local: InteractiveVariable[] }
  readOnlyVariableIds: ReadonlySet<string>
  renderTarget: RenderResultTarget
}) {
  const labels = useInteractiveLabels()
  const [invalidTimeout, setInvalidTimeout] = useState(false)
  const newOption = (index: number): InteractiveFollowUpOption => ({
    id: createId('response'), label: `${labels.response} ${index + 1}`,
  })

  if (!value) return <Button type="button" variant="outline" size="sm" onClick={() => {
    const option = newOption(0)
    setInvalidTimeout(false)
    onChange({ timeoutMs: 6000, defaultOptionId: option.id, options: [option] })
  }}>{labels.addFollowUp}</Button>

  function updateOption(next: InteractiveFollowUpOption) {
    if (value) onChange({ ...value, options: value.options.map((option) => option.id === next.id ? next : option) })
  }

  return (
    <div className="grid min-w-0 gap-3">
      <label className="grid gap-1 text-xs font-medium">
        {labels.prompt}
        <Input key={value.prompt} defaultValue={value.prompt ?? ''} onBlur={(event) => {
          const prompt = event.currentTarget.value.trim()
          if (prompt !== (value.prompt ?? '')) onChange({ ...value, prompt })
        }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }} />
      </label>
      <AudioField label={labels.introAudio} audioRef={value.introAudioRef} onChange={(introAudioRef) => {
        const { introAudioRef: _previous, ...followUp } = value
        onChange({ ...followUp, ...(introAudioRef && { introAudioRef }) })
      }} />
      <label className="grid gap-1 text-xs font-medium">
        {labels.responseTimeout}
        <Input key={value.timeoutMs} type="number" min={1} max={60} step="any" defaultValue={value.timeoutMs / 1000}
          aria-invalid={invalidTimeout || undefined} onChange={() => setInvalidTimeout(false)} onBlur={(event) => {
            const timeoutMs = Math.round(event.currentTarget.valueAsNumber * 1000)
            const valid = timeoutMs >= 1000 && timeoutMs <= 60000
            setInvalidTimeout(!valid)
            if (valid && value.timeoutMs !== timeoutMs) onChange({ ...value, timeoutMs })
          }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
      </label>
      {invalidTimeout && <span role="alert" className="text-xs text-destructive">{labels.invalidResponseTimeout}</span>}
      <div className="grid gap-1 text-xs font-medium">
        {labels.responseDefault}
        <InteractiveSelect label={labels.responseDefault} value={value.defaultOptionId}
          options={value.options.map(({ id, label }) => ({ value: id, label }))}
          onChange={(defaultOptionId) => onChange({ ...value, defaultOptionId })} />
      </div>
      {value.options.map((option, index) => {
        const label = `${labels.response} ${index + 1}`
        return (
          <fieldset key={option.id} aria-label={`${label} ${labels.responseSettings}`} className="grid min-w-0 gap-2 rounded-lg border p-2">
            <label className="grid gap-1 text-xs font-medium">
              {label}
              <Input key={option.label} defaultValue={option.label} onBlur={(event) => {
                const next = event.currentTarget.value.trim()
                event.currentTarget.value = next || option.label
                if (next && next !== option.label) updateOption({ ...option, label: next })
              }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }} />
            </label>
            <AudioField label={labels.responseAudio} audioRef={option.audioRef} onChange={(audioRef) => {
              const { audioRef: _previous, ...response } = option
              updateOption({ ...response, ...(audioRef && { audioRef }) })
            }} />
            <InteractiveEffectsEditor compact variables={variables} effects={option.effects ?? []} readOnlyVariableIds={readOnlyVariableIds}
              onChange={(effects) => updateOption({ ...option, effects })} />
            {renderTarget({ kind: 'response', edgeId, optionId: option.id }, option.resultEdgeId)}
            <Button type="button" variant="ghost" size="xs" className="justify-self-end" disabled={value.options.length === 1}
              onClick={() => {
                const options = value.options.filter(({ id }) => id !== option.id)
                const defaultOptionId = value.defaultOptionId === option.id ? options[0]!.id : value.defaultOptionId
                onChange({ ...value, options, defaultOptionId })
              }}>{labels.removeResponse}</Button>
          </fieldset>
        )
      })}
      <div className="flex flex-wrap justify-between gap-2">
        <Button type="button" variant="outline" size="xs"
          onClick={() => onChange({ ...value, options: [...value.options, newOption(value.options.length)] })}>
          {labels.addResponse}
        </Button>
        <Button type="button" variant="ghost" size="xs" className="text-destructive"
          onClick={() => onChange(undefined)}>{labels.removeFollowUp}</Button>
      </div>
    </div>
  )
}
