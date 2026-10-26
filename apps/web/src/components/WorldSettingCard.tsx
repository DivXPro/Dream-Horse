import { useEffect, useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, Trash2 } from 'lucide-react'
import type { WorldSetting } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

export function WorldSettingCard({ setting, onChange, onDelete }: {
  setting: WorldSetting
  onChange(setting: WorldSetting): void
  onDelete(setting: WorldSetting): void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: setting.id })
  const [name, setName] = useState(setting.name)
  const [content, setContent] = useState(setting.content)
  const [focused, setFocused] = useState<'name' | 'content' | null>(null)

  useEffect(() => { if (focused !== 'name') setName(setting.name) }, [setting.name, focused])
  useEffect(() => { if (focused !== 'content') setContent(setting.content) }, [setting.content, focused])

  const saveName = () => {
    const trimmed = name.trim()
    if (!trimmed) { setName(setting.name); return }
    if (trimmed !== setting.name || content !== setting.content) onChange({ ...setting, name: trimmed, content })
  }
  const saveContent = () => {
    if (content !== setting.content || name.trim() !== setting.name) {
      onChange({ ...setting, name: name.trim() || setting.name, content })
    }
  }
  return (
    <Card
      ref={setNodeRef}
      data-testid={`world-setting-card-${setting.id}`}
      className={cn('group relative', isDragging && 'opacity-40')}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <CardHeader className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`拖拽${setting.name}排序`}
          className="shrink-0 cursor-grab active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical />
        </Button>
        <Input
          aria-label="设定名称"
          value={name}
          onChange={(event) => setName(event.target.value)}
          onFocus={() => setFocused('name')}
          onBlur={() => { setFocused(null); saveName() }}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`删除${setting.name}`}
          className="absolute top-2 right-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
          onClick={() => onDelete(setting)}
        >
          <Trash2 />
        </Button>
      </CardHeader>
      <CardContent>
        <Textarea
          aria-label="设定内容"
          value={content}
          className="min-h-32 resize-none border-transparent bg-transparent px-0 shadow-none focus-visible:border-input"
          onChange={(event) => setContent(event.target.value)}
          onFocus={() => setFocused('content')}
          onBlur={() => { setFocused(null); saveContent() }}
        />
      </CardContent>
    </Card>
  )
}
