import { useEffect, useMemo, useState } from 'react'
import { Plus } from '@phosphor-icons/react'
import type { WorldbuildingSetting } from '@dreamloom/script-core'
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
import { WorldbuildingSettingCardGrid } from '../components/WorldbuildingSettingCardGrid.js'
import { WorldbuildingSettingEditSheet } from '../components/WorldbuildingSettingEditSheet.js'
import { useAppRuntime } from '../runtime.js'
import { useTranslation } from '@/i18n/index.js'
import { moveWorldbuildingSettingTo, sortWorldbuildingSettings } from '../worldbuilding/ordering.js'
import {
  createSettingsFromTemplate,
  WORLDBUILDING_TEMPLATES,
} from '../worldbuilding/templates.js'
import type { WorldbuildingTemplate } from '../worldbuilding/templates.js'

export function WorldbuildingView() {
  const { entityStore } = useAppRuntime()
  const { t } = useTranslation()
  const [version, setVersion] = useState(0)
  useEffect(() => entityStore.subscribe(() => setVersion((value) => value + 1)), [entityStore])
  const settings = useMemo(
    () => sortWorldbuildingSettings(entityStore.getWorldbuildingSettings()),
    [entityStore, version],
  )
  const [createOpen, setCreateOpen] = useState(false)
  const [deleting, setDeleting] = useState<WorldbuildingSetting | null>(null)

  const applyTemplate = (template: WorldbuildingTemplate) => {
    for (const setting of createSettingsFromTemplate(template, entityStore.getWorldbuildingSettings(), t)) {
      entityStore.upsertWorldbuildingSetting(setting)
    }
  }

  const reorder = (activeId: string, overId: string) => {
    const previous = entityStore.getWorldbuildingSettings()
    const next = moveWorldbuildingSettingTo(previous, activeId, overId)
    for (const setting of next) {
      const prior = previous.find((item) => item.id === setting.id)
      if (prior?.sortOrder !== setting.sortOrder) entityStore.upsertWorldbuildingSetting(setting)
    }
  }

  const confirmDelete = () => {
    if (deleting === null) return
    entityStore.deleteWorldbuildingSetting(deleting.id)
    setDeleting(null)
  }

  return (
    <div data-testid="worldbuilding-view" className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border bg-sidebar px-6 py-3 backdrop-blur-xl">
        <Button className="ml-auto" size="sm" variant="accent" onClick={() => setCreateOpen(true)}>
          <Plus data-icon="inline-start" />
          {t('worldbuilding.create')}
        </Button>
      </div>

      <div className="flex-1 overflow-auto">
        <section className="border-b border-border px-6 py-5">
          <h2 className="mb-1 text-sm font-medium">{t('worldbuilding.templates.heading')}</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            {t('worldbuilding.templates.subtitle')}
          </p>
          <div
            data-testid="worldbuilding-template-grid"
            className="grid items-stretch gap-4 sm:grid-cols-2 xl:grid-cols-3"
          >
            {WORLDBUILDING_TEMPLATES.map((template) => (
              <Card
                key={template.id}
                data-testid={`worldbuilding-template-${template.id}`}
                className="relative isolate min-h-48 flex-row gap-0 overflow-hidden bg-card py-0 has-data-[slot=card-footer]:pb-0"
              >
                <div
                  data-testid="worldbuilding-template-artwork"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 right-0 w-[46%] bg-cover bg-right bg-no-repeat [mask-image:linear-gradient(to_right,transparent_0%,black_32%)] dark:opacity-70"
                  style={{ backgroundImage: `url(${template.imageSrc})` }}
                />
                <div className="relative z-10 flex w-[58%] min-w-0 flex-col">
                  <CardHeader className="px-5 pt-5">
                    <CardTitle>{t(template.nameKey)}</CardTitle>
                    <CardDescription>{t(template.descriptionKey)}</CardDescription>
                  </CardHeader>
                  <CardFooter className="mt-auto p-5 pt-4">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={t('worldbuilding.templates.apply', { name: t(template.nameKey) })}
                      onClick={() => applyTemplate(template)}
                    >
                      {t('worldbuilding.templates.applyShort')}
                    </Button>
                  </CardFooter>
                </div>
              </Card>
            ))}
          </div>
        </section>

        <section className="@container/worldbuilding flex flex-col gap-4 p-6">
          {settings.length === 0 ? (
            <div className="flex min-h-48 flex-col items-center justify-center gap-2 text-center">
              <p className="text-sm font-medium">{t('worldbuilding.empty.title')}</p>
              <p className="text-sm text-muted-foreground">{t('worldbuilding.empty.hint')}</p>
            </div>
          ) : (
            <WorldbuildingSettingCardGrid
              settings={settings}
              onReorder={reorder}
              onChange={(setting) => entityStore.upsertWorldbuildingSetting(setting)}
              onDelete={setDeleting}
            />
          )}
        </section>
      </div>

      <WorldbuildingSettingEditSheet open={createOpen} onOpenChange={setCreateOpen} />

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('worldbuilding.delete.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('worldbuilding.delete.detail')}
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
