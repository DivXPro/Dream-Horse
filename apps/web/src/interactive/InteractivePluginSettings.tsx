import { useState } from 'react'
import { InteractivePluginRefSchema, type InteractiveEdge, type InteractivePluginRef } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useInteractiveLabels } from './interactive-labels.js'

export function InteractivePluginSettings({ choices, value, onChange }: {
  choices: readonly Pick<InteractiveEdge, 'id' | 'label'>[]
  value: InteractivePluginRef | undefined
  onChange: (value: InteractivePluginRef | undefined) => void
}) {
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
