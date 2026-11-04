import { useEffect, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'

export type ImageGenDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** 说明行:参考图/风格等会随提示词一起提交的材料。 */
  description?: string | undefined
  /** 预填提示词(可改);每次打开时重置。 */
  defaultPrompt: string
  submitLabel?: string
  /**
   * Create the image-gen job. On reject the dialog stays open and shows the
   * (server) error message — same contract as VideoGenDialog's onGenerate.
   */
  onSubmit: (prompt: string) => Promise<void>
}

/**
 * Shared AI 生图 dialog (角色形象 / 定妆照 / 场景堪景): one editable prompt
 * textarea plus an optional materials line. Submit hands the prompt back to
 * the caller, which creates the image-gen job; progress/failure render on the
 * originating card, not here.
 */
export function ImageGenDialog({
  open,
  onOpenChange,
  title,
  description,
  defaultPrompt,
  submitLabel = '生成',
  onSubmit,
}: ImageGenDialogProps) {
  const [prompt, setPrompt] = useState(defaultPrompt)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  useEffect(() => {
    if (open) {
      setPrompt(defaultPrompt)
      setError(null)
      setSubmitting(false)
    }
  }, [open, defaultPrompt])

  const submit = async () => {
    const trimmed = prompt.trim()
    if (trimmed === '' || submitting) return
    setError(null)
    setSubmitting(true)
    try {
      await onSubmit(trimmed)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="image-gen-dialog"
        // 由 @mention tag 卡片打开时属于卡片会话:tag 卡片的外点关闭逻辑
        // 忽略 data-dl-mention-aux 内的交互(浮层 portal 在卡片 DOM 之外)。
        data-dl-mention-aux=""
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description !== undefined && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <Textarea
          rows={5}
          value={prompt}
          data-testid="image-gen-prompt"
          aria-label="生图提示词"
          onChange={(event) => setPrompt(event.target.value)}
        />
        {error !== null && (
          <Alert variant="destructive" data-testid="image-gen-error">
            <TriangleAlert />
            <AlertTitle>生成失败</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button disabled={prompt.trim() === '' || submitting} onClick={() => void submit()}>
            {submitting ? '提交中…' : submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
