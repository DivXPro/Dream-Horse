import { useState } from 'react'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core'
import { rectSortingStrategy, SortableContext, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { DragOverlay } from '@dnd-kit/core'
import type { WorldbuildingSetting } from '@dreamloom/script-core'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { WorldbuildingSettingCard } from './WorldbuildingSettingCard.js'

export function WorldbuildingSettingCardGrid({ settings, onReorder, onChange, onDelete }: {
  settings: readonly WorldbuildingSetting[]
  onReorder(activeId: string, overId: string): void
  onChange(setting: WorldbuildingSetting): void
  onDelete(setting: WorldbuildingSetting): void
}) {
  const [activeId, setActiveId] = useState<string | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const start = ({ active }: DragStartEvent) => setActiveId(String(active.id))
  const end = ({ active, over }: DragEndEvent) => {
    setActiveId(null)
    if (over && active.id !== over.id) onReorder(String(active.id), String(over.id))
  }
  const active = settings.find((item) => item.id === activeId)
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={start} onDragEnd={end} onDragCancel={() => setActiveId(null)}>
      <SortableContext items={settings.map((item) => item.id)} strategy={rectSortingStrategy}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {settings.map((setting, index) => <WorldbuildingSettingCard key={setting.id} setting={setting} index={index} onChange={onChange} onDelete={onDelete} />)}
        </div>
      </SortableContext>
      <DragOverlay>
        {active ? <Card className="shadow-xl"><CardHeader><CardTitle>{active.name}</CardTitle></CardHeader><CardContent>{active.content}</CardContent></Card> : null}
      </DragOverlay>
    </DndContext>
  )
}
