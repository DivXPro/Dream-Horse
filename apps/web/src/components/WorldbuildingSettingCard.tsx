import { useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { CaretRight, Check, CircleNotch as LoaderCircle, DotsSixVertical, Trash as Trash2, X } from '@phosphor-icons/react'
import type { WorldbuildingSetting } from '@dreamloom/script-core'
import { Button, destructiveActionClassName } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'

const cardTransition = { type: 'spring' as const, stiffness: 320, damping: 32 }

export function WorldbuildingSettingPreview({ name, content }: Pick<WorldbuildingSetting, 'name' | 'content'>) {
  const { t } = useTranslation()
  const preview = content.trim()

  return (
    <span className="grid min-w-0 gap-2">
      <span className="flex min-w-0 items-center gap-1.5 pe-14">
        <span className="truncate font-heading text-[15px] leading-5 font-semibold">{name}</span>
        <CaretRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-hover/open:text-foreground group-focus-visible/open:text-foreground rtl:rotate-180" />
      </span>
      <span className="line-clamp-5 min-h-25 text-[13px] leading-5 wrap-anywhere whitespace-pre-wrap text-muted-foreground">
        {preview || t('worldbuilding.card.placeholder')}
      </span>
    </span>
  )
}

export function WorldbuildingSettingCard({ setting, index, onChange, onDelete }: {
  setting: WorldbuildingSetting
  index: number
  onChange(setting: WorldbuildingSetting): void
  onDelete(setting: WorldbuildingSetting): void
}) {
  const { t } = useTranslation()
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: setting.id })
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

  return (
    <Dialog open={open} onOpenChange={closeDialog}>
      <motion.div
        layoutId={cardId}
        transition={reduceMotion ? { duration: 0 } : cardTransition}
        className="min-w-0 rounded-xl"
      >
        <Card
          data-testid={`worldbuilding-setting-card-${setting.id}`}
          className={cn(
            'group relative gap-0 bg-card py-0 hover:ring-foreground/20',
            isDragging && 'opacity-40',
          )}
          style={{ transform: CSS.Transform.toString(transform), transition }}
          ref={setNodeRef}
        >
          <DialogTrigger
            aria-label={t('worldbuilding.card.openAria', { name: setting.name })}
            className="group/open block w-full cursor-pointer rounded-xl px-4 py-3.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <WorldbuildingSettingPreview name={setting.name} content={content} />
          </DialogTrigger>
          <div className="absolute end-2 top-2 flex items-center gap-0.5">
            <Button
              ref={setActivatorNodeRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              {...attributes}
              {...listeners}
              aria-label={t('worldbuilding.card.reorderAria', { name: setting.name })}
              className="touch-none cursor-grab active:cursor-grabbing"
            >
              <DotsSixVertical aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t('worldbuilding.card.deleteAria', { name: setting.name })}
              className={`pointer-events-none opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 ${destructiveActionClassName}`}
              onClick={() => onDelete(setting)}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        </Card>
      </motion.div>

      <DialogContent
        initialFocus={textareaRef}
        overlayClassName="motion-reduce:animate-none motion-reduce:transition-none"
        className="grid max-h-[min(82vh,760px)] w-[min(680px,calc(100vw-2rem))] max-w-none grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-2xl p-0 motion-reduce:animate-none motion-reduce:transition-none"
      >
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
  )
}
