import { useEffect, useRef, useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react'
import type { WorldSetting } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'

/** 收起时约 4 行的高度(96px),与 transition 共用。 */
const COLLAPSED_MAX_HEIGHT = 96

export function WorldSettingCard({ setting, onChange, onDelete }: {
  setting: WorldSetting
  onChange(setting: WorldSetting): void
  onDelete(setting: WorldSetting): void
}) {
  const { t } = useTranslation()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: setting.id })
  const [content, setContent] = useState(setting.content)
  const [contentFocused, setContentFocused] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [showToggle, setShowToggle] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!contentFocused) setContent(setting.content)
  }, [setting.content, contentFocused])

  useEffect(() => {
    const el = textareaRef.current
    if (!el || expanded) return
    setShowToggle(el.scrollHeight > el.clientHeight)
  }, [content, expanded])

  const saveContent = () => {
    if (content !== setting.content) onChange({ ...setting, content })
  }
  return (
    <Card
      ref={setNodeRef}
      data-testid={`world-setting-card-${setting.id}`}
      className={cn('group relative', isDragging && 'opacity-40')}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <CardHeader className="cursor-grab active:cursor-grabbing" {...attributes} {...listeners}>
        <CardTitle>{setting.name}</CardTitle>
      </CardHeader>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t('worldview.card.deleteAria', { name: setting.name })}
        className="absolute top-2 right-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => onDelete(setting)}
      >
        <Trash2 />
      </Button>
      <CardContent>
        <Textarea
          ref={textareaRef}
          aria-label={t('worldview.card.contentAria')}
          value={content}
          placeholder={t('worldview.card.placeholder')}
          className={cn(
            'resize-none border-0 bg-transparent px-0 shadow-none outline-none focus-visible:border-0 focus-visible:ring-0 focus-visible:bg-muted/30 transition-[max-height] duration-200 ease-in-out',
            expanded ? 'min-h-32' : 'min-h-0 overflow-hidden',
          )}
          style={expanded ? undefined : { maxHeight: COLLAPSED_MAX_HEIGHT }}
          onChange={(event) => setContent(event.target.value)}
          onFocus={() => { setContentFocused(true); setExpanded(true) }}
          onBlur={() => { setContentFocused(false); saveContent() }}
        />
        {showToggle && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={
              expanded
                ? t('worldview.card.collapseAria', { name: setting.name })
                : t('worldview.card.expandAria', { name: setting.name })
            }
            className="mt-1 h-6 gap-1 px-2 text-xs text-muted-foreground"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
            {expanded ? t('worldview.card.collapse') : t('worldview.card.expand')}
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
