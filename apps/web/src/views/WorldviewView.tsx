import { useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import type { WorldSetting } from '@dreamloom/script-core'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { WorldSettingCardGrid } from '../components/WorldSettingCardGrid.js'
import { WorldSettingEditSheet } from '../components/WorldSettingEditSheet.js'
import { useAppRuntime } from '../runtime.js'
import { moveWorldSettingTo, sortWorldSettings } from '../worldview/ordering.js'
import {
  createSettingsFromTemplate,
  WORLDVIEW_TEMPLATES,
} from '../worldview/templates.js'
import type { WorldviewTemplate } from '../worldview/templates.js'

export function WorldviewView() {
  const { entityStore } = useAppRuntime()
  const [version, setVersion] = useState(0)
  useEffect(() => entityStore.subscribe(() => setVersion((value) => value + 1)), [entityStore])
  const settings = useMemo(
    () => sortWorldSettings(entityStore.getWorldSettings()),
    [entityStore, version],
  )
  const [createOpen, setCreateOpen] = useState(false)
  const [deleting, setDeleting] = useState<WorldSetting | null>(null)

  const applyTemplate = (template: WorldviewTemplate) => {
    for (const setting of createSettingsFromTemplate(template, entityStore.getWorldSettings())) {
      entityStore.upsertWorldSetting(setting)
    }
  }

  const reorder = (activeId: string, overId: string) => {
    const previous = entityStore.getWorldSettings()
    const next = moveWorldSettingTo(previous, activeId, overId)
    for (const setting of next) {
      const prior = previous.find((item) => item.id === setting.id)
      if (prior?.sortOrder !== setting.sortOrder) entityStore.upsertWorldSetting(setting)
    }
  }

  const confirmDelete = () => {
    if (deleting === null) return
    entityStore.deleteWorldSetting(deleting.id)
    setDeleting(null)
  }

  return (
    <div data-testid="worldview-view" className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border px-6 py-3">
        <h1 className="flex items-baseline gap-2 text-base font-semibold">
          世界观
          <span className="text-sm font-normal text-muted-foreground">{settings.length}</span>
        </h1>
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <Plus data-icon="inline-start" />
          新建设定
        </Button>
      </div>

      <div className="flex-1 overflow-auto">
        <section className="border-b border-border px-6 py-5">
          <h2 className="mb-1 text-sm font-medium">官方模板</h2>
          <p className="mb-4 text-sm text-muted-foreground">从一组基础设定开始，应用后仍可自由编辑。</p>
          <div className="grid gap-4 md:grid-cols-2">
            {WORLDVIEW_TEMPLATES.map((template) => (
              <Card key={template.id} size="sm">
                <CardHeader>
                  <CardTitle>{template.name}</CardTitle>
                  <CardDescription>{template.description}</CardDescription>
                </CardHeader>
                <CardFooter>
                  <Button variant="outline" size="sm" onClick={() => applyTemplate(template)}>
                    应用{template.name}模板
                  </Button>
                </CardFooter>
              </Card>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-4 p-6">
          {settings.length === 0 ? (
            <div className="flex min-h-48 flex-col items-center justify-center gap-2 text-center">
              <p className="text-sm font-medium">还没有世界观设定</p>
              <p className="text-sm text-muted-foreground">新建设定，或从官方模板开始</p>
            </div>
          ) : (
            <WorldSettingCardGrid
              settings={settings}
              onReorder={reorder}
              onChange={(setting) => entityStore.upsertWorldSetting(setting)}
              onDelete={setDeleting}
            />
          )}
        </section>
      </div>

      <WorldSettingEditSheet open={createOpen} onOpenChange={setCreateOpen} />

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除设定</AlertDialogTitle>
            <AlertDialogDescription>
              确定删除“{deleting?.name}”吗？此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmDelete}>
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
