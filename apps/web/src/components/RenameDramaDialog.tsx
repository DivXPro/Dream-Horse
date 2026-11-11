import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { renameDrama } from '../dramas/api.js'
import type { DramaSummary } from '../dramas/api.js'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'

type RenameDramaDialogProps = {
  drama: DramaSummary | null
  onOpenChange: (open: boolean) => void
  onRenamed: (drama: DramaSummary) => void
}

export function RenameDramaDialog({ drama, onOpenChange, onRenamed }: RenameDramaDialogProps) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const { t } = useTranslation()

  useEffect(() => {
    setName(drama?.name ?? '')
    setError(null)
    setSaving(false)
  }, [drama])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!drama) return
    const trimmed = name.trim()
    if (!trimmed) {
      setError('请填写剧目名称。')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const updated = await renameDrama(drama.id, trimmed)
      onRenamed(updated)
      onOpenChange(false)
    } catch (cause) {
      setError(errorText(cause, t))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={drama !== null} onOpenChange={(nextOpen) => { if (!saving) onOpenChange(nextOpen) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>重命名剧目</DialogTitle>
          <DialogDescription>修改剧目名称，剧本正文不受影响。</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="rename-script-name" className="text-sm font-medium">剧目名称</label>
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
