import { useEffect, useMemo, useState } from 'react'
import { Plus } from '@phosphor-icons/react'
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
import { useTranslation } from '@/i18n/index.js'
import { moveWorldSettingTo, sortWorldSettings } from '../worldview/ordering.js'
import {
  createSettingsFromTemplate,
  WORLDVIEW_TEMPLATES,
} from '../worldview/templates.js'
import type { WorldviewTemplate } from '../worldview/templates.js'

export function WorldviewView() {
  const { entityStore } = useAppRuntime()
  const { t } = useTranslation()
  const [version, setVersion] = useState(0)
  useEffect(() => entityStore.subscribe(() => setVersion((value) => value + 1)), [entityStore])
  const settings = useMemo(
    () => sortWorldSettings(entityStore.getWorldSettings()),
    [entityStore, version],
  )
  const [createOpen, setCreateOpen] = useState(false)
  const [deleting, setDeleting] = useState<WorldSetting | null>(null)

  const applyTemplate = (template: WorldviewTemplate) => {
    for (const setting of createSettingsFromTemplate(template, entityStore.getWorldSettings(), t)) {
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
      <div className="flex items-center justify-between border-b border-border bg-sidebar px-6 py-3 backdrop-blur-xl">
        <Button className="ml-auto" size="sm" onClick={() => setCreateOpen(true)}>
          <Plus data-icon="inline-start" />
          {t('worldview.create')}
        </Button>
      </div>

      <div className="flex-1 overflow-auto">
        <section className="border-b border-border px-6 py-5">
          <h2 className="mb-1 text-sm font-medium">{t('worldview.templates.heading')}</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            {t('worldview.templates.subtitle')}
          </p>
          <div
            data-testid="worldview-template-grid"
            className="grid items-stretch gap-4 sm:grid-cols-2 xl:grid-cols-3"
          >
            {WORLDVIEW_TEMPLATES.map((template) => (
              <Card
                key={template.id}
                data-testid={`worldview-template-${template.id}`}
                className="min-h-48 flex-row gap-0 bg-white py-0 has-data-[slot=card-footer]:pb-0"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <CardHeader className="px-5 pt-5">
                    <CardTitle>{t(template.nameKey)}</CardTitle>
                    <CardDescription>{t(template.descriptionKey)}</CardDescription>
                  </CardHeader>
                  <CardFooter className="mt-auto p-5 pt-4">
                    <Button variant="outline" size="sm" onClick={() => applyTemplate(template)}>
                      {t('worldview.templates.apply', { name: t(template.nameKey) })}
                    </Button>
                  </CardFooter>
                </div>
                <div className="relative w-[42%] shrink-0 overflow-hidden">
                  <img
                    data-testid="worldview-template-artwork"
                    src={template.imageSrc}
                    alt=""
                    className="absolute inset-0 h-full w-full object-contain object-right [mask-image:linear-gradient(to_right,black_55%,transparent_100%)]"
                  />
                </div>
              </Card>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-4 p-6">
          {settings.length === 0 ? (
            <div className="flex min-h-48 flex-col items-center justify-center gap-2 text-center">
              <p className="text-sm font-medium">{t('worldview.empty.title')}</p>
              <p className="text-sm text-muted-foreground">{t('worldview.empty.hint')}</p>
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
            <AlertDialogTitle>{t('worldview.delete.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('worldview.delete.detail')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmDelete}>
              {t('entity.drawer.confirmDelete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
