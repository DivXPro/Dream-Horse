import { useEffect, useState } from 'react'
import { createId } from '@dreamloom/script-core'
import type { WorldSetting } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { useAppRuntime } from '../runtime.js'
import { useTranslation } from '@/i18n/index.js'

export function WorldSettingEditSheet({ open, onOpenChange }: {
  open: boolean
  onOpenChange(open: boolean): void
}) {
  const { entityStore } = useAppRuntime()
  const { t } = useTranslation()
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
          <SheetTitle>{t('worldview.create')}</SheetTitle>
          <SheetDescription>{t('worldview.sheet.description')}</SheetDescription>
        </SheetHeader>
        <div className="grid flex-1 content-start gap-4 px-4">
          <label className="grid gap-2 text-sm">
            {t('worldview.sheet.nameLabel')}
            <Input
              aria-label={t('worldview.sheet.nameLabel')}
              value={name}
              onChange={(event) => setName(event.target.value)}
              {...NO_SUGGESTIONS}
            />
          </label>
          {!valid && <p className="text-sm text-destructive">{t('worldview.sheet.nameRequired')}</p>}
        </div>
        <SheetFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!valid} onClick={save}>
            {t('common.save')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
