import { useState } from 'react'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core'
import { rectSortingStrategy, SortableContext, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { DragOverlay } from '@dnd-kit/core'
import type { WorldbuildingSetting } from '@dreamloom/script-core'
import { Card } from '@/components/ui/card'
import { WorldbuildingSettingCard, WorldbuildingSettingPreview } from './WorldbuildingSettingCard.js'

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
        <div className="grid grid-cols-1 items-start gap-3 @min-[44rem]/worldbuilding:grid-cols-2">
          {settings.map((setting, index) => <WorldbuildingSettingCard key={setting.id} setting={setting} index={index} onChange={onChange} onDelete={onDelete} />)}
        </div>
      </SortableContext>
      <DragOverlay>
        {active ? (
          <Card aria-hidden="true" className="pointer-events-none gap-0 px-4 py-3.5 shadow-xl">
            <WorldbuildingSettingPreview name={active.name} content={active.content} />
          </Card>
        ) : null}
      </DragOverlay>
    </DndContext>
  )
}
