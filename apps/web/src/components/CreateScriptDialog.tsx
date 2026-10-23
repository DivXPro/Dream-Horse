import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { createWorkspace } from '../workspaces/api.js'
import type { WorkspaceSummary } from '../workspaces/api.js'

type CreateScriptDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (workspace: WorkspaceSummary) => void
}

export function CreateScriptDialog({ open, onOpenChange, onCreated }: CreateScriptDialogProps) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setError('请填写剧本名称。')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const workspace = await createWorkspace(trimmed)
      setName('')
      onCreated(workspace)
      onOpenChange(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '剧本创建失败，请重试。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!saving) onOpenChange(nextOpen)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>新建剧本</DialogTitle>
          <DialogDescription>创建一部独立作品，之后可以在作品中添加剧集。</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="new-script-name" className="text-sm font-medium">
              剧本名称
            </label>
            <Input
              id="new-script-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：雨夜便利店"
              maxLength={120}
              autoFocus
            />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              取消
            </Button>
            <Button type="submit" disabled={saving || !name.trim()}>
              {saving ? '创建中…' : '创建并进入'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
