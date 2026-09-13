import { useEffect, useState } from 'react'
import type { Shot } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import type { VideoGenProviderDto } from '../videogen/api.js'

export type VideoGenDialogInput = {
  prompt: string
  durationSec: number
  resolution: string
  aspectRatio: string
  provider?: string
}

/** Short display names for provider ids; unknown ids render as-is. */
const PROVIDER_LABELS: Record<string, string> = {
  seedance: 'Seedance',
  'kling-video': 'Kling',
  veo: 'Veo',
  'minimax-video': 'MiniMax',
}

/**
 * The 生成视频 form: prompt (seeded from the shot's description + camera
 * movement), duration, resolution and aspect ratio — option lists come from
 * the selected provider's advertised capabilities, and the provider select
 * only appears when more than one is configured. Submission delegates to
 * `onGenerate`; the dialog stays open with the server's error message when it
 * fails.
 */
export function VideoGenDialog({
  open,
  onOpenChange,
  shot,
  providers,
  defaultProvider,
  onGenerate,
}: {
  open: boolean
  onOpenChange(open: boolean): void
  shot: Shot
  providers: VideoGenProviderDto[]
  defaultProvider: string | null
  onGenerate(input: VideoGenDialogInput): Promise<void>
}) {
  const [prompt, setPrompt] = useState('')
  const [durationSec, setDurationSec] = useState(5)
  const [resolutionRaw, setResolutionRaw] = useState('720p')
  const [aspectRatioRaw, setAspectRatioRaw] = useState('16:9')
  const [providerId, setProviderId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Seed fields each time the dialog opens (a fresh attempt, not a resume).
  useEffect(() => {
    if (!open) return
    setPrompt([shot.movement ? `${shot.movement}镜头` : '', shot.description].filter(Boolean).join('：'))
    setDurationSec(5)
    setResolutionRaw('720p')
    setAspectRatioRaw('16:9')
    setProviderId(defaultProvider ?? providers[0]?.id ?? '')
    setSubmitting(false)
    setError(null)
  }, [open, shot, providers, defaultProvider])

  const provider =
    providers.find((item) => item.id === providerId) ??
    providers.find((item) => item.id === defaultProvider) ??
    providers[0]
  const caps = provider?.capabilities

  // Snap the raw selections onto what the provider actually accepts.
  const resolutionOptions = caps?.resolutions ?? []
  const resolution = resolutionOptions.includes(resolutionRaw)
    ? resolutionRaw
    : (resolutionOptions[0] ?? '720p')
  const ratioOptions = caps?.aspectRatios ?? []
  const aspectRatio = ratioOptions.includes(aspectRatioRaw)
    ? aspectRatioRaw
    : (ratioOptions[0] ?? '16:9')
  const durationRange = caps?.durationRange

  const submit = async () => {
    if (submitting || prompt.trim() === '') return
    setSubmitting(true)
    setError(null)
    try {
      await onGenerate({
        prompt: prompt.trim(),
        durationSec: durationRange
          ? Math.min(durationRange[1], Math.max(durationRange[0], Math.round(durationSec)))
          : durationSec,
        resolution,
        aspectRatio,
        ...(provider ? { provider: provider.id } : {}),
      })
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="video-gen-dialog">
        <DialogHeader>
          <DialogTitle>生成视频</DialogTitle>
          <DialogDescription>以当前分镜图为首帧，生成该镜头的视频。</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-muted-foreground">提示词</span>
            <Textarea
              aria-label="提示词"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="描述镜头内容、运镜与氛围"
            />
          </label>

          <div className="flex gap-2.5">
            <label className="flex w-24 shrink-0 flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">时长(秒)</span>
              <Input
                aria-label="时长(秒)"
                type="number"
                min={durationRange?.[0] ?? 1}
                max={durationRange?.[1] ?? 60}
                step={1}
                value={durationSec}
                onChange={(event) => setDurationSec(Number(event.target.value))}
              />
            </label>
            <label className="flex flex-1 flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">分辨率</span>
              <Select value={resolution} onValueChange={(next) => setResolutionRaw(next ?? '720p')}>
                <SelectTrigger aria-label="分辨率" size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  {resolutionOptions.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="flex flex-1 flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">画幅</span>
              <Select value={aspectRatio} onValueChange={(next) => setAspectRatioRaw(next ?? '16:9')}>
                <SelectTrigger aria-label="画幅" size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  {ratioOptions.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          </div>

          {providers.length > 1 && (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">生成服务</span>
              <Select value={provider?.id ?? ''} onValueChange={(next) => setProviderId(next ?? '')}>
                <SelectTrigger aria-label="生成服务" size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  {providers.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {PROVIDER_LABELS[item.id] ?? item.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          )}

          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <DialogClose size="sm">取消</DialogClose>
          <Button size="sm" disabled={submitting || prompt.trim() === ''} onClick={() => void submit()}>
            {submitting ? '提交中…' : '开始生成'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
