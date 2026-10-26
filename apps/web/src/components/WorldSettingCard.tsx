import { useEffect, useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Trash2 } from 'lucide-react'
import type { WorldSetting } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

export function WorldSettingCard({ setting, onChange, onDelete }: {
  setting: WorldSetting
  onChange(setting: WorldSetting): void
  onDelete(setting: WorldSetting): void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: setting.id })
  const [content, setContent] = useState(setting.content)
  const [contentFocused, setContentFocused] = useState(false)

  useEffect(() => {
    if (!contentFocused) setContent(setting.content)
  }, [setting.content, contentFocused])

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
        aria-label={`删除${setting.name}`}
        className="absolute top-2 right-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => onDelete(setting)}
      >
        <Trash2 />
      </Button>
      <CardContent>
        <Textarea
          aria-label="设定内容"
          value={content}
          placeholder="补充这个世界观设定…"
          className="min-h-32 resize-none border-0 bg-transparent px-0 text-muted-foreground shadow-none outline-none focus-visible:border-0 focus-visible:ring-0 focus-visible:bg-muted/30"
          onChange={(event) => setContent(event.target.value)}
          onFocus={() => setContentFocused(true)}
          onBlur={() => { setContentFocused(false); saveContent() }}
        />
      </CardContent>
    </Card>
  )
}
