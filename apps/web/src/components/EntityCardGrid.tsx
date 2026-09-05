import { useRef, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { ImageUp, Shirt, Sparkles, Trash2, User } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter } from '@/components/ui/card'

/** Icon-labelled stat shown under the card media (e.g. Clapperboard + "2场"). */
export type EntityCardStat = {
  icon: LucideIcon
  text: string
}

/**
 * 服化道 facet (Laper 卡片「高级」tab): 定妆照/参考图 + 服化道描述摘录.
 * Present only on character cards; when set (and the grid gets
 * `onUploadLook`), the card renders 形象/服化道 mini-tabs.
 */
export type EntityCardLook = {
  imageUrl?: string
  note?: string
}

/**
 * Entity-agnostic card descriptor consumed by EntityCardGrid. Views map their
 * own records (characters, locations) into this shape — the grid holds no
 * entity-specific knowledge.
 */
export type EntityCardItem = {
  id: string
  name: string
  /**
   * Secondary line overlaid with the name on the media block (character:
   * 男 · 28岁 · 修士). When absent (locations), the name renders in the card
   * body instead of on the media.
   */
  meta?: string
  /** Bio/description excerpt, clamped to three lines. */
  subtitle?: string
  stats: EntityCardStat[]
  placeholderColor?: string
  /**
   * Placeholder treatment when no image is uploaded: 'gradient' (default,
   * solid character color + person icon) for colored entities like characters;
   * 'dashed' (neutral dashed border + centered hint) for color-less entities
   * like locations.
   */
  placeholderVariant?: 'gradient' | 'dashed'
  imageUrl?: string
  look?: EntityCardLook
}

export type EntityCardGridProps = {
  items: EntityCardItem[]
  onEdit: (item: EntityCardItem) => void
  onUpload: (item: EntityCardItem, file: File) => void
  /** Upload in the 服化道 tab (定妆照). Required for the tabs to render. */
  onUploadLook?: (item: EntityCardItem, file: File) => void
  /** Delete the 定妆照 in the 服化道 tab. */
  onDeleteLook?: (item: EntityCardItem) => void
}

const LOOK_NOTE_FALLBACK = '暂无服化道描述…'

function EntityCard({
  item,
  onEdit,
  onUpload,
  onUploadLook,
  onDeleteLook,
}: {
  item: EntityCardItem
  onEdit: (item: EntityCardItem) => void
  onUpload: (item: EntityCardItem, file: File) => void
  onUploadLook?: (item: EntityCardItem, file: File) => void
  onDeleteLook?: (item: EntityCardItem) => void
}) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const lookInputRef = useRef<HTMLInputElement>(null)
  const hasLook = item.look !== undefined && onUploadLook !== undefined
  const [tab, setTab] = useState<'main' | 'look'>('main')
  const lookActive = hasLook && tab === 'look'
  const hasImage = (lookActive ? item.look?.imageUrl : item.imageUrl) !== undefined
  // Laper 式双色渐变:角色色 → 加深 68%,底部足够深,白字无需黑纱。
  const gradientColor = item.placeholderColor ?? '#64748b'
  const gradient = `linear-gradient(${gradientColor} 0%, color-mix(in srgb, ${gradientColor} 68%, black) 100%)`

  return (
    <div
      className={cn(
        'flex flex-col',
        // 有 tab 时:外壳统一承担圆角/描边/阴影,内部无任何分割线
        hasLook &&
          'overflow-hidden rounded-3xl bg-card text-sm text-card-foreground shadow-sm ring-1 ring-foreground/10 transition-shadow hover:shadow-md',
      )}
      data-testid={`entity-card-${item.id}`}
    >
      {/* 形象/服化道 tab:撑满卡宽;选中项与卡身无缝。未选中项的描边拆三件:
          before 画分隔线+底边直线段(距外角 12px 处收笔,避免横线穿出圆角),
          after 在外下角画向下弯的肘形弧接续。 */}
      {hasLook && (
        <div role="tablist" aria-label={`${item.name}卡片视图`} className="flex">
          {(
            [
              ['main', '形象'],
              ['look', '服化道'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              data-card-tab={value}
              onClick={() => setTab(value)}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 py-2 text-xs font-medium transition-colors',
                tab === value
                  ? 'bg-card text-foreground'
                  : cn(
                      'relative bg-muted/40 text-muted-foreground after:absolute after:top-full after:-mt-px after:h-3 after:w-3 after:border-t after:border-border/60 after:bg-muted/40 before:absolute before:inset-y-0 before:border-b before:border-border/60 hover:bg-muted/70 hover:text-foreground hover:after:bg-muted/70',
                      value === 'main'
                        ? // 分隔线在右侧(border-r 顺 rounded-br 弯入底边线),外角在左
                          'before:right-0 before:left-3 before:rounded-br-xl before:border-r after:left-0 after:rounded-tl-xl after:border-l'
                        : // 分隔线在左侧(border-l 顺 rounded-bl 弯入底边线),外角在右
                          'before:right-3 before:left-0 before:rounded-bl-xl before:border-l after:right-0 after:rounded-tr-xl after:border-r',
                    ),
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <Card
        size="sm"
        className={cn(
          'gap-0 pt-0',
          hasLook
            ? 'rounded-none shadow-none ring-0'
            : 'rounded-3xl shadow-sm transition-shadow hover:shadow-md',
        )}
      >
        {/* 媒体区内嵌(Laper):四周留白 + 正方形 + rounded-2xl */}
        <div className="p-2">
          <div className="relative aspect-square w-full overflow-hidden rounded-2xl">
            {lookActive ? (
              item.look?.imageUrl !== undefined ? (
                <img
                  src={item.look.imageUrl}
                  alt={`${item.name}定妆照`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div
                  data-placeholder-variant="gradient"
                  className="flex h-full w-full flex-col items-center justify-center gap-1.5"
                  style={{ background: gradient }}
                >
                  <Shirt className="size-10 text-white/50" strokeWidth={1.5} />
                  <span className="text-xs text-white/70">尚无定妆照</span>
                </div>
              )
            ) : item.imageUrl ? (
              <img src={item.imageUrl} alt={item.name} className="h-full w-full object-cover" />
            ) : item.placeholderVariant === 'dashed' ? (
              <div
                data-placeholder-variant="dashed"
                className="flex h-full w-full items-center justify-center rounded-xl border-2 border-dashed border-border bg-muted/40"
              >
                <span className="text-xs font-medium text-muted-foreground">上传形象</span>
              </div>
            ) : (
              <div
                data-placeholder-variant="gradient"
                className="flex h-full w-full items-center justify-center"
                style={{ background: gradient }}
              >
                <User className="size-12 text-white/50" strokeWidth={1.5} />
              </div>
            )}
            {/* 名字叠在色块/图片上(角色);虚线占位(场地)的名字在卡身 */}
            {item.placeholderVariant !== 'dashed' && (
              <>
                {/* 上传的照片明暗不可控,底部轻压暗保证白字可读;渐变占位本身够深 */}
                {hasImage && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/45 to-transparent" />
                )}
                <div className="absolute inset-x-0 bottom-0 flex flex-col gap-0.5 p-3.5">
                  <span className="truncate text-base font-semibold text-white">{item.name}</span>
                  {item.meta !== undefined && !lookActive && (
                    <span className="truncate text-xs text-white/80">{item.meta}</span>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        <CardContent className="flex flex-1 flex-col gap-2 pt-1">
          {item.placeholderVariant === 'dashed' && (
            <div className="truncate text-sm font-semibold">{item.name}</div>
          )}
          {lookActive ? (
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-muted-foreground">服化道描述</span>
              <p
                data-testid={`entity-card-look-note-${item.id}`}
                className="line-clamp-3 min-h-15 rounded-lg border border-border/60 p-2 text-[13px] leading-5 text-muted-foreground"
              >
                {item.look?.note !== undefined && item.look.note !== ''
                  ? item.look.note
                  : LOOK_NOTE_FALLBACK}
              </p>
            </div>
          ) : (
            <>
              {/* 统计徽章(Laper):带边框的小 pill */}
              <div className="flex items-center gap-1.5">
                {item.stats.map((stat) => (
                  <span
                    key={stat.text}
                    className="inline-flex items-center gap-1 rounded-full border border-border/60 px-1.5 py-0.5 text-[11px] text-muted-foreground"
                  >
                    <stat.icon className="size-3" />
                    {stat.text}
                  </span>
                ))}
              </div>
              {item.subtitle !== undefined && (
                <p className="line-clamp-3 min-h-15 text-[13px] leading-5 text-muted-foreground">
                  {item.subtitle}
                </p>
              )}
            </>
          )}
        </CardContent>
        <CardFooter className={cn('gap-2', lookActive && 'flex-col items-stretch')}>
          {lookActive ? (
            <>
              {/* 服化道 tab:仅图片操作——无定妆照「上传」,有定妆照「替换/删除」;生图暂为置灰占位 */}
              <div className="flex gap-2">
                {item.look?.imageUrl !== undefined ? (
                  <>
                    <Button
                      variant="outline"
                      size="xs"
                      className="flex-1 rounded-full"
                      aria-label={`替换${item.name}定妆照`}
                      onClick={() => lookInputRef.current?.click()}
                    >
                      <ImageUp data-icon="inline-start" />
                      替换
                    </Button>
                    {onDeleteLook !== undefined && (
                      <Button
                        variant="outline"
                        size="xs"
                        className="flex-1 rounded-full"
                        aria-label={`删除${item.name}定妆照`}
                        onClick={() => onDeleteLook(item)}
                      >
                        <Trash2 data-icon="inline-start" />
                        删除
                      </Button>
                    )}
                  </>
                ) : (
                  <Button
                    variant="outline"
                    size="xs"
                    className="flex-1 rounded-full"
                    aria-label={`上传${item.name}定妆照`}
                    onClick={() => lookInputRef.current?.click()}
                  >
                    <ImageUp data-icon="inline-start" />
                    上传
                  </Button>
                )}
              </div>
              <Button
                variant="outline"
                size="xs"
                className="w-full rounded-full"
                disabled
                title="AI 生图即将上线"
              >
                <Sparkles data-icon="inline-start" />
                生图
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                size="xs"
                className="flex-1 rounded-full"
                onClick={() => onEdit(item)}
              >
                编辑
              </Button>
              <Button
                variant="outline"
                size="xs"
                className="flex-1 rounded-full"
                aria-label={`上传${item.name}形象`}
                onClick={() => fileInputRef.current?.click()}
              >
                <ImageUp data-icon="inline-start" />
                上传
              </Button>
            </>
          )}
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
          {hasLook && (
            <input
              ref={lookInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              data-testid={`styling-input-${item.id}`}
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) onUploadLook(item, file)
                event.target.value = ''
              }}
            />
          )}
        </CardFooter>
      </Card>
    </div>
  )
}

/**
 * Shared entity card grid (Tasks 13 + 15), restyled after Laper's 角色总览:
 * full-bleed media block with the name/meta overlaid in white, icon-labelled
 * stat row, three-line excerpt, and paired outline actions. Character cards
 * additionally carry Laper's 画像/高级 pattern as 形象/服化道 mini-tabs (the
 * look facet). All behavior is driven by the item descriptors and the
 * callbacks.
 */
export function EntityCardGrid({
  items,
  onEdit,
  onUpload,
  onUploadLook,
  onDeleteLook,
}: EntityCardGridProps) {
  return (
    <div
      className="grid grid-cols-[repeat(auto-fill,minmax(240px,280px))] gap-5"
      data-testid="entity-grid"
    >
      {items.map((item) => (
        <EntityCard
          key={item.id}
          item={item}
          onEdit={onEdit}
          onUpload={onUpload}
          {...(onUploadLook !== undefined ? { onUploadLook } : {})}
          {...(onDeleteLook !== undefined ? { onDeleteLook } : {})}
        />
      ))}
    </div>
  )
}
