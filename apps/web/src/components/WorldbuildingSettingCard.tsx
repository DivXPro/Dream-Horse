import { useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Check, CircleNotch as LoaderCircle, Trash as Trash2, X } from '@phosphor-icons/react'
import type { WorldbuildingSetting } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'

const cardTransition = { type: 'spring' as const, stiffness: 320, damping: 32 }

export function WorldbuildingSettingCard({ setting, index, onChange, onDelete }: {
  setting: WorldbuildingSetting
  index: number
  onChange(setting: WorldbuildingSetting): void
  onDelete(setting: WorldbuildingSetting): void
}) {
  const { t } = useTranslation()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: setting.id })
  const [content, setContent] = useState(setting.content)
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const contentRef = useRef(setting.content)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reduceMotion = useReducedMotion()
  const cardId = `worldbuilding-setting-card-${setting.id}`

  useEffect(() => {
    if (!open) {
      contentRef.current = setting.content
      setContent(setting.content)
      setSaving(false)
    }
  }, [setting.content, open])

  useEffect(() => {
    if (!open) return
    textareaRef.current?.focus()
  }, [open])

  useEffect(() => () => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
  }, [])

  const persistContent = (nextContent: string) => {
    if (nextContent !== setting.content) onChange({ ...setting, content: nextContent })
    setSaving(false)
  }

  const updateContent = (nextContent: string) => {
    contentRef.current = nextContent
    setContent(nextContent)
    setSaving(true)
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => persistContent(nextContent), 450)
  }

  const closeDialog = (nextOpen: boolean) => {
    if (!nextOpen) {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      persistContent(contentRef.current)
    } else {
      contentRef.current = setting.content
      setContent(setting.content)
    }
    setOpen(nextOpen)
  }

  const preview = content.trim() || t('worldbuilding.card.placeholder')
  return (
    <>
      <motion.div
        layoutId={cardId}
        transition={reduceMotion ? { duration: 0 } : cardTransition}
        className="rounded-xl"
      >
        <Card
          data-testid={`worldbuilding-setting-card-${setting.id}`}
          className={cn(
            'group relative rounded-xl border-border/70 bg-card shadow-sm transition-[border-color,box-shadow,background-color] duration-200 ease-in-out hover:border-border hover:shadow-md',
            isDragging && 'opacity-40',
          )}
          style={{ transform: CSS.Transform.toString(transform), transition }}
          ref={setNodeRef}
        >
          <CardHeader className="cursor-grab pb-2 active:cursor-grabbing" {...attributes} {...listeners}>
            <div className="flex min-w-0 items-center gap-2.5">
              <span aria-hidden="true" className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground/60">
                {String(index + 1).padStart(2, '0')}
              </span>
              <CardTitle className="truncate text-[15px] font-semibold tracking-[-0.015em]">
                {setting.name}
              </CardTitle>
            </div>
          </CardHeader>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('worldbuilding.card.deleteAria', { name: setting.name })}
            className="absolute top-2 right-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              onDelete(setting)
            }}
          >
            <Trash2 />
          </Button>
          <CardContent className="pt-0">
            <button
              type="button"
              className="block w-full rounded-md px-0 py-1 text-left text-[13px] leading-[1.7] text-foreground/75 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              aria-label={t('worldbuilding.card.openAria', { name: setting.name })}
              onClick={(event) => {
                event.stopPropagation()
                closeDialog(true)
              }}
            >
              <span className={cn(
                'block min-h-[4.5rem] max-h-[4.5rem] overflow-hidden whitespace-pre-wrap [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:3]',
                !content.trim() && 'text-muted-foreground/55',
              )}>
                {preview}
              </span>
              <span className="flex h-5 items-center justify-end text-[11px] leading-4 text-muted-foreground/75">
                {content.length > 140 && <>{t('worldbuilding.card.open')} <span aria-hidden="true" className="ml-1">↗</span></>}
              </span>
            </button>
          </CardContent>
        </Card>
      </motion.div>

      <Dialog open={open} onOpenChange={closeDialog}>
        <DialogContent overlayClassName="motion-reduce:animate-none motion-reduce:transition-none" className="grid max-h-[min(82vh,760px)] w-[min(680px,calc(100vw-2rem))] max-w-none grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-2xl p-0 motion-reduce:animate-none motion-reduce:transition-none">
          <motion.div
            layoutId={cardId}
            transition={reduceMotion ? { duration: 0 } : cardTransition}
            className="flex min-h-0 flex-col"
          >
            <DialogHeader className="bg-muted px-6 py-5">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-1.5">
                  <div className="font-mono text-[10px] tracking-[0.16em] text-muted-foreground/60">
                    {t('worldbuilding.card.eyebrow')} · {String(index + 1).padStart(2, '0')}
                  </div>
                  <DialogTitle className="text-lg font-semibold tracking-[-0.02em]">
                    {setting.name}
                  </DialogTitle>
                  <DialogDescription>{t('worldbuilding.sheet.description')}</DialogDescription>
                </div>
                <DialogClose aria-label={t('common.close')} variant="ghost" size="icon-sm" className="-mr-2 -mt-1">
                  <X />
                </DialogClose>
              </div>
            </DialogHeader>

            <div className="min-h-0 overflow-y-auto px-6 py-5">
              <Textarea
                ref={textareaRef}
                aria-label={t('worldbuilding.card.contentAria')}
                value={content}
                placeholder={t('worldbuilding.card.placeholder')}
                className="min-h-[280px] resize-y border-0 bg-transparent p-0 text-[14px] leading-7 shadow-none focus-visible:ring-0"
                onChange={(event) => updateContent(event.target.value)}
              />
            </div>

            <div aria-live="polite" className="flex items-center gap-2 px-6 py-3 text-xs text-muted-foreground">
              {saving ? <LoaderCircle className="size-3 animate-spin" /> : <Check className="size-3" />}
              {saving ? t('worldbuilding.card.saving') : t('worldbuilding.card.saved')}
            </div>
          </motion.div>
        </DialogContent>
      </Dialog>
    </>
  )
}
