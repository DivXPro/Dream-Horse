import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAppRuntime } from '../runtime.js'
import type { SchemaFormControlProps } from './InteractionParameterForm.js'
import { useInteractiveLabels } from './interactive-labels.js'

export function InteractionAudioControl({ value, controls, onChange }: SchemaFormControlProps) {
  const { assetStore } = useAppRuntime()
  const labels = useInteractiveLabels()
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
      <Input {...controls} type="file" accept="audio/*" disabled={status === 'uploading'} onChange={(event) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void upload(file)
      }} />
      {status === 'uploading' && <span role="status">{labels.uploadingAudio}</span>}
      {status === 'failed' && <span role="alert" className="text-destructive">{labels.audioUploadFailed}</span>}
      {typeof value === 'string' && Boolean(value) && <div className="flex items-center justify-between gap-2 text-muted-foreground">
        <span>{labels.audioAttached}</span>
        <Button type="button" variant="ghost" size="xs" disabled={status === 'uploading'} onClick={() => onChange(undefined)}>
          {labels.removeAudio}
        </Button>
      </div>}
    </div>
  )
}
