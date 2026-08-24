import { useRef } from 'react'
import { ImageUp } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter } from '@/components/ui/card'

/**
 * Entity-agnostic card descriptor consumed by EntityCardGrid. Views map their
 * own records (characters, locations) into this shape — the grid holds no
 * entity-specific knowledge.
 */
export type EntityCardItem = {
  id: string
  name: string
  subtitle?: string
  badges: string[]
  placeholderColor?: string
  /**
   * Placeholder treatment when no image is uploaded: 'gradient' (default,
   * tinted by placeholderColor) for colored entities like characters;
   * 'dashed' (neutral dashed border + centered hint) for color-less entities
   * like locations.
   */
  placeholderVariant?: 'gradient' | 'dashed'
  imageUrl?: string
}

export type EntityCardGridProps = {
  items: EntityCardItem[]
  onEdit: (item: EntityCardItem) => void
  onUpload: (item: EntityCardItem, file: File) => void
}

function EntityCard({
  item,
  onEdit,
  onUpload,
}: {
  item: EntityCardItem
  onEdit: (item: EntityCardItem) => void
  onUpload: (item: EntityCardItem, file: File) => void
}) {
  const fileInputRef = useRef<HTMLInputElement>(null)

  return (
    <Card size="sm" data-testid={`entity-card-${item.id}`} className="gap-0">
      <div className="aspect-[16/10] w-full overflow-hidden rounded-t-xl">
        {item.imageUrl ? (
          <img src={item.imageUrl} alt={item.name} className="h-full w-full object-cover" />
        ) : item.placeholderVariant === 'dashed' ? (
          <div
            data-placeholder-variant="dashed"
            className="flex h-full w-full items-center justify-center border-2 border-dashed border-border bg-muted/40"
          >
            <span className="text-xs font-medium text-muted-foreground">上传形象</span>
          </div>
        ) : (
          <div
            data-placeholder-variant="gradient"
            className="flex h-full w-full items-center justify-center"
            style={{
              background: `linear-gradient(180deg, ${item.placeholderColor ?? '#64748b'}88, ${
                item.placeholderColor ?? '#64748b'
              })`,
            }}
          >
            <span className="text-xs font-medium text-white/90">上传形象</span>
          </div>
        )}
      </div>
      <CardContent className="flex flex-col gap-1.5 pt-3">
        <div className="truncate text-sm font-semibold">{item.name}</div>
        <div className="flex flex-wrap gap-1">
          {item.badges.map((badge) => (
            <Badge key={badge} variant="secondary">
              {badge}
            </Badge>
          ))}
        </div>
        {item.subtitle !== undefined && (
          <p className="truncate text-xs text-muted-foreground">{item.subtitle}</p>
        )}
      </CardContent>
      <CardFooter className="gap-2">
        <Button variant="outline" size="xs" onClick={() => onEdit(item)}>
          编辑
        </Button>
        <Button
          variant="ghost"
          size="xs"
          aria-label={`上传${item.name}形象`}
          onClick={() => fileInputRef.current?.click()}
        >
          <ImageUp data-icon="inline-start" />
          上传形象
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          data-testid={`avatar-input-${item.id}`}
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) onUpload(item, file)
            event.target.value = ''
          }}
        />
      </CardFooter>
    </Card>
  )
}

/**
 * Shared entity card grid (Tasks 13 + 15): responsive auto-fill grid of cards
 * with a 16:10 image/gradient area, name, stat badges, one-line subtitle, and
 * edit/upload actions. All behavior is driven by the item descriptors and the
 * two callbacks.
 */
export function EntityCardGrid({ items, onEdit, onUpload }: EntityCardGridProps) {
  return (
    <div
      className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4"
      data-testid="entity-grid"
    >
      {items.map((item) => (
        <EntityCard key={item.id} item={item} onEdit={onEdit} onUpload={onUpload} />
      ))}
    </div>
  )
}
