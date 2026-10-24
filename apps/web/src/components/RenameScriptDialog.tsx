import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { renameWorkspace } from '../workspaces/api.js'
import type { WorkspaceSummary } from '../workspaces/api.js'

type RenameScriptDialogProps = {
  workspace: WorkspaceSummary | null
  onOpenChange: (open: boolean) => void
  onRenamed: (workspace: WorkspaceSummary) => void
}

export function RenameScriptDialog({ workspace, onOpenChange, onRenamed }: RenameScriptDialogProps) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setName(workspace?.name ?? '')
    setError(null)
    setSaving(false)
  }, [workspace])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!workspace) return
    const trimmed = name.trim()
    if (!trimmed) {
      setError('请填写剧本名称。')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const updated = await renameWorkspace(workspace.id, trimmed)
      onRenamed(updated)
      onOpenChange(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '剧本重命名失败，请重试。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={workspace !== null} onOpenChange={(nextOpen) => { if (!saving) onOpenChange(nextOpen) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>重命名剧本</DialogTitle>
          <DialogDescription>修改作品名称，剧本内容不受影响。</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="rename-script-name" className="text-sm font-medium">剧本名称</label>
            <Input id="rename-script-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} autoFocus />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>取消</Button>
            <Button type="submit" disabled={saving || !name.trim()}>{saving ? '保存中…' : '保存'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
