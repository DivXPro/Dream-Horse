import { useId } from 'react'
import { createId, InteractiveEffectSchema, InteractiveFollowUpSchema } from '@dreamloom/script-core'
import type { InteractiveFollowUp, InteractiveVariable } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { InteractionAudioControl } from './InteractionAudioControl.js'
import { InteractionSchemaForm, type SchemaFormObject, type SchemaFormUi } from './InteractionParameterForm.js'
import type { RenderResultTarget } from './InteractiveChallengeEditor.js'
import { InteractiveEffectsEditor } from './InteractiveRules.js'
import { useInteractiveLabels } from './interactive-labels.js'

const followUpSchema = {
  type: 'object',
  properties: {
    prompt: { type: 'string' },
    introAudioRef: { type: 'string', minLength: 1 },
    options: {
      type: 'array', minItems: 1,
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', minLength: 1 },
          label: { type: 'string', minLength: 1 },
          audioRef: { type: 'string', minLength: 1 },
          effects: { type: 'array', items: { type: 'object', properties: {} } },
          resultEdgeId: { type: 'string', minLength: 1 },
        },
        required: ['id', 'label'],
      },
    },
    defaultOptionId: { type: 'string', minLength: 1 },
    timeoutMs: { type: 'integer', minimum: 1000, maximum: 60000 },
  },
  required: ['options'],
} as const satisfies SchemaFormObject

const effectsSchema = InteractiveEffectSchema.array()

export function AudioField({ label, audioRef, onChange }: {
  label: string
  audioRef: string | undefined
  onChange: (assetId: string | undefined) => void
}) {
  const id = useId()
  const labelId = `${id}-label`
  return (
    <div className="grid min-w-0 gap-1 text-xs">
      <label id={labelId} htmlFor={id} className="font-medium">{label}</label>
      <InteractionAudioControl value={audioRef} parent={undefined}
        controls={{ id, 'aria-labelledby': labelId, 'aria-describedby': undefined, 'aria-invalid': undefined }}
        onChange={(value) => onChange(typeof value === 'string' ? value : undefined)} />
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
  const newOption = (index: number) => ({
    id: createId('response'), label: `${labels.response} ${index + 1}`,
  })

  if (!value) return <Button type="button" variant="outline" size="sm"
    onClick={() => onChange({ options: [newOption(0)] })}>{labels.addFollowUp}</Button>

  const { prompt, introAudioRef, timeoutMs, defaultOptionId, options } = value
  const formValue = {
    ...(prompt !== undefined && { prompt }),
    ...(introAudioRef !== undefined && { introAudioRef }),
    ...(timeoutMs !== undefined && { timeoutMs }),
    ...(defaultOptionId !== undefined && { defaultOptionId }),
    options: options.map(({ id, label, audioRef, effects, resultEdgeId }) => ({
      id, label,
      ...(audioRef !== undefined && { audioRef }),
      ...(effects !== undefined && { effects }),
      ...(resultEdgeId !== undefined && { resultEdgeId }),
    })),
  }
  const uiSchema: SchemaFormUi = {
    order: ['/prompt', '/introAudioRef', '/options'],
    fields: {
      '/prompt': { label: labels.prompt, commitOnBlur: true },
      '/introAudioRef': { label: labels.introAudio, control: 'audio' },
      '/timeoutMs': { hidden: true },
      '/defaultOptionId': { hidden: true },
      '/options': {
        list: {
          itemKey: 'id',
          itemLabel: `${labels.response} {index} ${labels.responseSettings}`,
          addLabel: labels.addResponse,
          removeLabel: labels.removeResponse,
          itemUiSchema: {
            order: ['/label', '/audioRef', '/effects', '/resultEdgeId'],
            fields: {
              '/id': { hidden: true },
              '/label': { label: `${labels.response} {index}`, commitOnBlur: true },
              '/audioRef': { label: labels.responseAudio, control: 'audio' },
              '/effects': { control: 'variable-effects' },
              '/resultEdgeId': { control: 'result-target' },
            },
          },
        },
      },
    },
  }

  return (
    <div className="grid min-w-0 gap-3">
      <InteractionSchemaForm schema={followUpSchema} uiSchema={uiSchema} value={formValue} createItem={(_, index) => newOption(index)}
        controls={{
          audio: (props) => <InteractionAudioControl {...props} />,
          'variable-effects': ({ value, onChange }) => <InteractiveEffectsEditor compact variables={variables}
            effects={effectsSchema.safeParse(value).data ?? []} readOnlyVariableIds={readOnlyVariableIds} onChange={onChange} />,
          'result-target': ({ parent, value }) => typeof parent?.id === 'string'
            ? renderTarget({ kind: 'response', edgeId, optionId: parent.id }, typeof value === 'string' ? value : undefined)
            : null,
        }}
        onChange={(next) => {
          const { defaultOptionId, ...draft } = next
          const hasDefault = typeof defaultOptionId === 'string' && Array.isArray(draft.options) &&
            draft.options.some((option) => typeof option === 'object' && option !== null &&
              !Array.isArray(option) && option.id === defaultOptionId)
          const parsed = InteractiveFollowUpSchema.safeParse({ ...draft, ...(hasDefault && { defaultOptionId }) })
          if (parsed.success) onChange(parsed.data)
        }} />
      <Button type="button" variant="ghost" size="xs" className="justify-self-start text-destructive"
        onClick={() => onChange(undefined)}>{labels.removeFollowUp}</Button>
    </div>
  )
}
