import { useEffect, useState } from 'react'
import { Package, Park, Users } from '@phosphor-icons/react'
import type { TFunction } from 'i18next'
import {
  CHARACTER_GENDER_OPTIONS,
  characterColorHex,
} from '@dreamloom/script-core'
import type { AssetStore, Character, Set, Prop } from '@dreamloom/script-core'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n'
import { ImageArea, type ImagePreviewItem } from '../components/ImageArea.js'
import { ImageGenerationOverlay } from '../components/ImageGenerationOverlay.js'
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip.js'
import { characterLookAssetId } from '../entities/character-look.js'
import type { ImageGenJobStatus } from '../imagegen/api.js'

export type ProductionEntityKind = 'character' | 'set' | 'prop'

export type ProductionEntityRef =
  | { kind: 'character'; entity: Character }
  | { kind: 'set'; entity: Set }
  | { kind: 'prop'; entity: Prop }

type ProductionEntityCardProps = ProductionEntityRef & {
  assetStore: AssetStore
  generationStatus?: ImageGenJobStatus | undefined
}

type EntityImage = ImagePreviewItem & {
  assetId: string
  label: string
}

const FALLBACK_ACCENT = '#7c7a73'

function initialFor(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? '·'
}

export function productionEntityMeta(
  ref: ProductionEntityRef,
  t: TFunction,
): string | undefined {
  if (ref.kind === 'character') {
    const character = ref.entity
    const meta = [
      character.gender !== undefined
        ? t(
            CHARACTER_GENDER_OPTIONS.find((option) => option.value === character.gender)?.labelKey ??
              'gender.other',
          )
        : undefined,
      character.age !== undefined
        ? t('script.mentionCard.ageUnit', { age: character.age })
        : undefined,
      character.occupation,
    ]
      .filter((part) => part !== undefined && part !== '')
      .join(' · ')
    return meta === '' ? undefined : meta
  }
  if (ref.kind === 'set') return ref.entity.groupName
  return ref.entity.category || t('script.mentionCard.uncategorized')
}

export function ProductionEntityCard(props: ProductionEntityCardProps) {
  const { kind, assetStore, generationStatus } = props
  const character = props.kind === 'character' ? props.entity : undefined
  const set = props.kind === 'set' ? props.entity : undefined
  const prop = props.kind === 'prop' ? props.entity : undefined
  const entityId = character?.id ?? set?.id ?? prop?.id ?? ''
  const entityName = character?.name ?? set?.name ?? prop?.name ?? ''
  const { t } = useTranslation()
  const [activeIndex, setActiveIndex] = useState(0)

  useEffect(() => {
    setActiveIndex(0)
  }, [kind, entityId])

  const images: EntityImage[] = []
  const addImage = (assetId: string | undefined, label: string, alt: string, role?: ImagePreviewItem['role']) => {
    if (assetId === undefined || images.some((image) => image.assetId === assetId)) return
    images.push({ assetId, url: assetStore.url(assetId), label, alt, ...(role ? { role } : {}) })
  }

  if (character !== undefined) {
    addImage(character.avatarAssetId, t('entity.cardGrid.mainImage.portrait'), character.name, 'frontal')
    addImage(
      characterLookAssetId(character, 'reference'),
      t('entity.cardGrid.stylingTab'),
      t('script.mentionCard.stylingAlt', { name: character.name }),
      'reference',
    )
    addImage(
      characterLookAssetId(character, 'three_view'),
      t('entity.cardGrid.threeViewTab'),
      t('script.mentionCard.threeViewAlt', { name: character.name }),
      'three_view',
    )
  } else if (set !== undefined) {
    addImage(
      set.imageAssetId,
      t('entity.cardGrid.mainImage.scout'),
      t('script.mentionCard.scoutRef', { name: set.name }),
      'main',
    )
    addImage(
      set.topViewAssetId,
      t('entity.multiView.topViewTab'),
      t('entity.multiView.altTopView', { name: set.name }),
      'top_view',
    )
    addImage(
      set.multiViewAssetId,
      t('entity.multiView.multiViewTab'),
      t('entity.multiView.altMultiView', { name: set.name }),
      'multi_view',
    )
  } else if (prop !== undefined) {
    addImage(prop.imageAssetId, t('production.toolbar.kind.prop'), prop.name)
  }

  useEffect(() => {
    if (activeIndex >= images.length) setActiveIndex(0)
  }, [activeIndex, images.length])

  const activeImage = images[activeIndex] ?? images[0]
  const description =
    character !== undefined
      ? character.bio || character.appearance || t('script.mentionCard.bioFallback')
      : set !== undefined
        ? set.description || t('script.mentionCard.setDescriptionFallback')
        : prop?.description || t('script.mentionCard.descriptionFallback')
  const accent =
    character !== undefined
      ? (characterColorHex(character.color) ?? FALLBACK_ACCENT)
      : FALLBACK_ACCENT
  const KindIcon = kind === 'character' ? Users : kind === 'set' ? Park : Package
  const showOverlay = images.length > 1 || description.length > 0

  return (
    <div
      className="group/entity relative aspect-square w-full overflow-hidden rounded-[calc(1.5rem-1px)] [clip-path:border-box]"
      data-testid={`production-entity-card-${entityId}`}
      data-entity-kind={kind}
    >
      <div
        data-testid={`production-entity-media-${entityId}`}
        className="relative size-full rounded-[inherit] bg-muted"
      >
        {activeImage !== undefined ? (
          <ImageArea
            imageUrl={activeImage.url}
            alt={activeImage.alt}
            previewImages={images}
            collectionTitle={character?.look?.name ? `${entityName} · ${character.look.name}` : entityName}
            className="h-full w-full bg-muted"
          />
        ) : (
          <div
            data-testid={`production-entity-empty-${entityId}`}
            className="absolute inset-0 overflow-hidden bg-[#0b0b0a]"
          >
            <div
              className="absolute inset-0"
              style={{
                background: `radial-gradient(circle at 22% 8%, ${accent}80, transparent 52%), linear-gradient(145deg, ${accent}33, #0b0b0a 72%)`,
              }}
            />
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,0.13)_1px,transparent_0)] bg-[size:18px_18px] opacity-30" />
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="select-none text-[92px] font-semibold leading-none tracking-[-0.08em] text-white/[0.07]">
                {initialFor(entityName)}
              </span>
            </div>
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
              <span className="flex size-14 items-center justify-center rounded-[20px] border border-white/12 bg-white/8 text-white/80 backdrop-blur-sm">
                <KindIcon className="size-6" weight="light" />
              </span>
              <span className="max-w-44 truncate px-4 text-xs font-medium text-white/45">
                {entityName}
              </span>
            </div>
          </div>
        )}

        <ImageGenerationOverlay
          busy={generationStatus !== undefined}
          status={generationStatus && t(`generationQueue.status.${generationStatus}`)}
        />

        {showOverlay && (
          <div
            data-testid={`production-entity-overlay-${entityId}`}
            className="nodrag pointer-events-none absolute inset-x-2 bottom-2 z-10 translate-y-1 opacity-0 transition-[opacity,transform] duration-150 ease-out group-hover/entity:pointer-events-auto group-hover/entity:translate-y-0 group-hover/entity:opacity-100 group-focus-within/entity:pointer-events-auto group-focus-within/entity:translate-y-0 group-focus-within/entity:opacity-100"
          >
            <div className="rounded-[18px] border border-white/10 bg-neutral-950/45 px-2.5 py-2 text-white shadow-[0_12px_40px_-12px_rgba(0,0,0,0.75)] backdrop-blur-xl">
              <p className="line-clamp-2 text-[11px] leading-4 text-white/70">{description}</p>
              {images.length > 1 && (
                <div className="mt-2 flex items-center gap-1 border-t border-white/10 pt-2">
                  {images.map((image, index) => (
                    <Tooltip key={image.assetId} delay={150}>
                      <TooltipTrigger
                        render={
                          <button
                            type="button"
                            aria-label={image.label}
                            aria-pressed={index === activeIndex}
                            data-testid={`production-entity-image-${entityId}-${index}`}
                            className={cn(
                              'size-7 shrink-0 overflow-hidden rounded-[9px] border transition-[opacity,border-color,transform] duration-150 hover:scale-105',
                              index === activeIndex
                                ? 'border-white/90 opacity-100 ring-2 ring-white/20'
                                : 'border-white/20 opacity-55 hover:opacity-100',
                            )}
                            onClick={(event) => {
                              event.stopPropagation()
                              setActiveIndex(index)
                            }}
                          >
                            <img src={image.url} alt="" className="size-full object-cover" />
                          </button>
                        }
                      />
                      <TooltipContent>{image.label}</TooltipContent>
                    </Tooltip>
                  ))}
                  <span className="ml-auto pl-1 text-[9px] tabular-nums text-white/50">
                    {activeIndex + 1}/{images.length}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
