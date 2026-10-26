import { useEffect, useState } from 'react'
import { createId } from '@dreamloom/script-core'
import type { WorldSetting } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { useAppRuntime } from '../runtime.js'

export function WorldSettingEditSheet({ open, onOpenChange }: {
  open: boolean
  onOpenChange(open: boolean): void
}) {
  const { entityStore } = useAppRuntime()
  const [name, setName] = useState('')

  useEffect(() => {
    if (!open) return
    setName('')
  }, [open])

  const valid = name.trim().length > 0
  const save = () => {
    if (!valid) return
    const next: WorldSetting = {
      id: createId('world'),
      name: name.trim(),
      content: '',
      sortOrder: entityStore.getWorldSettings().reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
      createdAt: Date.now(),
    }
    entityStore.upsertWorldSetting(next)
    onOpenChange(false)
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent data-testid="world-setting-edit-sheet" className="sm:max-w-md">
        <SheetHeader>
          <SheetTitle>新建设定</SheetTitle>
          <SheetDescription>记录这个世界不可违背的规则与背景。</SheetDescription>
        </SheetHeader>
        <div className="grid flex-1 content-start gap-4 px-4">
          <label className="grid gap-2 text-sm">
            设定名称
            <Input
              aria-label="设定名称"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {!valid && <p className="text-sm text-destructive">请输入设定名称</p>}
        </div>
        <SheetFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button disabled={!valid} onClick={save}>保存</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
