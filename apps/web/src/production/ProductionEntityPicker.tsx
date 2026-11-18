import { useState } from 'react'
import { MapPin, Package, User } from '@phosphor-icons/react'
import type { AssetStore } from '@dreamloom/script-core'
import { InputClear } from '@/components/ui/input-clear'
import { useTranslation } from '@/i18n'
import { useProductionFlow } from './flow-context.js'
import { characterLookAssetId } from '../entities/character-look.js'

export type ProductionEntityKind = 'character' | 'prop' | 'location'

export type ProductionEntityGroup = {
  kind: ProductionEntityKind
  label: string
  icon: typeof User
  entities: readonly {
    id: string
    name: string
    description?: string | undefined
    imageUrl?: string | undefined
  }[]
}

function firstAssetUrl(assetStore: AssetStore, ...assetIds: (string | undefined)[]) {
  const assetId = assetIds.find((candidate) => candidate !== undefined)
  return assetId === undefined ? undefined : assetStore.url(assetId)
}

export function useProductionEntityGroups(): ProductionEntityGroup[] {
  const { t } = useTranslation()
  const { entityStore, assetStore } = useProductionFlow()

  return [
    {
      kind: 'character',
      label: t('production.toolbar.kind.character'),
      icon: User,
      entities: entityStore.getCharacters().map((entity) => ({
        id: entity.id,
        name: entity.name,
        description: entity.bio || entity.appearance || entity.look?.stylingNote || undefined,
        imageUrl: firstAssetUrl(
          assetStore,
          entity.avatarAssetId,
          characterLookAssetId(entity, 'reference'),
          characterLookAssetId(entity, 'three_view'),
        ),
      })),
    },
    {
      kind: 'prop',
      label: t('production.toolbar.kind.prop'),
      icon: Package,
      entities: entityStore.getProps().map((entity) => ({
        id: entity.id,
        name: entity.name,
        description: entity.description || undefined,
        imageUrl: entity.imageAssetId ? assetStore.url(entity.imageAssetId) : undefined,
      })),
    },
    {
      kind: 'location',
      label: t('production.toolbar.kind.location'),
      icon: MapPin,
      entities: entityStore.getLocations().map((entity) => ({
        id: entity.id,
        name: entity.name,
        description: entity.description || undefined,
        imageUrl: firstAssetUrl(
          assetStore,
          entity.imageAssetId,
          entity.topViewAssetId,
          entity.multiViewAssetId,
        ),
      })),
    },
  ]
}

export function EntityPickerContent({
  group,
  isVisible,
  onAdd,
  autoFocus = false,
}: {
  group: ProductionEntityGroup
  isVisible(nodeId: string): boolean
  onAdd(nodeId: string): void
  autoFocus?: boolean
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const Icon = group.icon
  const keyword = query.trim().toLowerCase()
  const filtered = group.entities.filter((entity) =>
    [entity.name, entity.description]
      .filter((value): value is string => value !== undefined)
      .some((value) => value.toLowerCase().includes(keyword)),
  )

  return (
    <>
      <InputClear
        value={query}
        onChange={setQuery}
        autoFocus={autoFocus}
        aria-label={t('production.toolbar.searchAria', { kind: group.label })}
        placeholder={t('production.toolbar.searchPlaceholder', { kind: group.label })}
        className="h-8 text-xs"
      />
      <div className="mt-1.5 flex max-h-72 flex-col gap-0.5 overflow-y-auto">
        {filtered.length === 0 ? (
          <p className="px-2 py-4 text-center text-xs text-muted-foreground">
            {group.entities.length === 0
              ? t('production.toolbar.emptyDict', { kind: group.label })
              : t('production.toolbar.noMatch')}
          </p>
        ) : (
          filtered.map((entity) => {
            const nodeId = `${group.kind}:${entity.id}`
            const visible = isVisible(nodeId)
            return (
              <button
                key={entity.id}
                type="button"
                disabled={visible}
                data-testid={`production-add-option-${nodeId}`}
                className="flex items-start gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => onAdd(nodeId)}
              >
                <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted ring-1 ring-border/60">
                  {entity.imageUrl ? (
                    <img
                      src={entity.imageUrl}
                      alt=""
                      className="size-12 object-cover"
                    />
                  ) : (
                    <Icon className="size-4 text-muted-foreground" />
                  )}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-xs font-medium">{entity.name}</span>
                    {visible && (
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {t('production.toolbar.added')}
                      </span>
                    )}
                  </span>
                  {entity.description !== undefined && (
                    <span className="line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                      {entity.description}
                    </span>
                  )}
                </span>
              </button>
            )
          })
        )}
      </div>
    </>
  )
}
