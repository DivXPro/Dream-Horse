import { useContext, useState } from 'react'
import { PaintBrush } from '@phosphor-icons/react'
import { characterLookJobRefId, type EntityStore } from '@dreamloom/script-core'
import { ImageOverlayButton } from '@/components/ui/icon-tooltip'
import { useTranslation } from '@/i18n'
import { UiError } from '@/i18n/ui-error.js'
import { characterLookAssetId } from '../entities/character-look.js'
import type { ImageGenModelDefaults, ResourceImageBinding, ImageGenTargetType } from '../imagegen/api.js'
import type { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { waitForImageJob } from '../imagegen/waitForImageJob.js'
import type { MediaRole } from '../media-library/api.js'
import { AppRuntimeContext } from '../runtime.js'
import type { ImagePreviewEdit } from './ImageArea.js'
import { ImageInpaintDialog, type ImageInpaintDialogSubmission } from './ImageInpaintDialog.js'

export type EntityCardInpaintConfig = {
  kind: ResourceImageBinding['entity']
  jobs: Pick<ReturnType<typeof useImageGenJobs>, 'createJob' | 'providers' | 'defaultProvider'> & {
    modelDefaults?: ImageGenModelDefaults
  }
}

type ImageSlot = 'main' | 'reference' | 'three_view' | 'top' | 'multi'
const SLOT_FOR_ROLE: Record<MediaRole, ImageSlot> = {
  main: 'main',
  frontal: 'main',
  reference: 'reference',
  three_view: 'three_view',
  top_view: 'top',
  multi_view: 'multi',
}
type InpaintTarget = {
  slot: ImageSlot
  assetId: string
  binding: ResourceImageBinding
  targetAssetType: ImageGenTargetType
  refId: string
}

function readTarget(store: EntityStore, entity: ResourceImageBinding['entity'], entityId: string, slot: ImageSlot): InpaintTarget | undefined {
  if (entity === 'character') {
    const character = store.getCharacter(entityId)
    if (!character) return undefined
    if (slot === 'main') {
      const assetId = character.avatarAssetId
      if (!assetId) return undefined
      return {
        slot, assetId, targetAssetType: 'character_avatar', refId: entityId,
        binding: { entity, entityId, field: 'avatarAssetId', expectedAssetId: assetId },
      }
    }
    if (slot !== 'reference' && slot !== 'three_view') return undefined
    const assetId = characterLookAssetId(character, slot)
    if (!assetId) return undefined
    return {
      slot, assetId, targetAssetType: 'character_styling', refId: characterLookJobRefId(entityId),
      binding: { entity, entityId, field: 'lookAsset', lookAssetRole: slot, expectedAssetId: assetId },
    }
  }
  if (entity === 'set') {
    const field = slot === 'top' ? 'topViewAssetId' : slot === 'multi' ? 'multiViewAssetId' : 'imageAssetId'
    const assetId = store.getSet(entityId)?.[field]
    if (!assetId) return undefined
    return {
      slot, assetId, targetAssetType: 'set_image', refId: entityId,
      binding: { entity, entityId, field, expectedAssetId: assetId },
    }
  }
  const assetId = store.getProp(entityId)?.imageAssetId
  if (!assetId) return undefined
  return {
    slot, assetId, targetAssetType: 'prop_image', refId: entityId,
    binding: { entity, entityId, field: 'imageAssetId', expectedAssetId: assetId },
  }
}

const ENTITY_REFRESH_KIND = { character: 'characters', set: 'sets', prop: 'props' } as const

export function useEntityImageInpaint(entityId: string, config: EntityCardInpaintConfig | undefined, busyTitle?: string) {
  const runtime = useContext(AppRuntimeContext)
  const { t } = useTranslation()
  const [target, setTarget] = useState<InpaintTarget | null>(null)
  const imageGen = runtime?.imageGen
  const selection = config?.jobs.modelDefaults?.edit ?? config?.jobs.modelDefaults?.generation
  const provider = config?.jobs.providers.find(({ id }) => id === (selection?.provider ?? config.jobs.defaultProvider))
  const capabilities = provider?.models?.find(({ id }) => id === selection?.model)?.capabilities ?? provider?.capabilities
  const supported = capabilities?.supports.mask === true && capabilities.modes.includes('edit')

  const renderButton = (slot: ImageSlot) => {
    if (!runtime || !imageGen || !config) return null
    const source = readTarget(runtime.entityStore, config.kind, entityId, slot)
    if (!source) return null
    return (
      <ImageOverlayButton
        label={t('production.nodes.inpaint')}
        title={busyTitle ?? t(supported ? 'production.nodes.inpaint' : 'production.nodes.inpaintUnsupported')}
        tooltip={busyTitle}
        disabled={!supported || busyTitle !== undefined}
        onClick={(event) => {
          event.stopPropagation()
          setTarget(source)
        }}
      >
        <PaintBrush />
      </ImageOverlayButton>
    )
  }

  const close = () => setTarget((current) => current === target ? null : current)
  const submit = async (source: InpaintTarget, { prompt, size, prepareBody }: ImageInpaintDialogSubmission) => {
    if (!runtime || !imageGen || !config || !supported) throw new UiError('production.nodes.inpaintUnsupported')
    const { entityStore } = runtime
    const { assetId, slot, binding, targetAssetType, refId } = source
    const job = await config.jobs.createJob({
      prompt, mode: 'edit', targetAssetType, refId, binding, referenceAssetIds: [assetId], size,
    }, {
      agent: false,
      beforeSubmit: async () => {
        await entityStore.waitForImageEntityWrites?.(binding.entity, entityId)
        if (readTarget(entityStore, binding.entity, entityId, slot)?.assetId !== assetId) {
          throw new UiError('production.nodes.inpaintFailed')
        }
      },
      prepareBody,
    })
    const completed = await waitForImageJob(imageGen, job)
    if (!completed.assetIds?.[0]) throw new UiError('production.nodes.inpaintFailed')
    void entityStore.refresh([ENTITY_REFRESH_KIND[binding.entity]]).catch(() => {})
  }

  const resolvePreviewEdit: ImagePreviewEdit['resolve'] = (image) => {
    if (!runtime || !imageGen || !config || !supported) return undefined
    const slot = SLOT_FOR_ROLE[image.role ?? 'main']
    const source = readTarget(runtime.entityStore, config.kind, entityId, slot)
    if (!source || runtime.assetStore.url(source.assetId) !== image.url) return undefined

    return async ({ prompt, mask, width, height, referenceAssetIds }) => {
      const dimensions = mask ?? { width, height }
      await submit(source, {
        prompt,
        size: {
          width: Math.max(256, Math.min(4096, dimensions.width || 1920)),
          height: Math.max(256, Math.min(4096, dimensions.height || 1080)),
        },
        prepareBody: async (body) => ({
          ...body,
          referenceAssetIds: [...(body.referenceAssetIds ?? []), ...(referenceAssetIds ?? [])],
          ...(mask ? { maskAssetId: (await runtime.assetStore.upload(mask.blob, 'production_image')).assetId } : {}),
        }),
      })
    }
  }

  return {
    renderButton,
    resolvePreviewEdit,
    resolvePreviewReferences: (image: Parameters<ImagePreviewEdit['resolve']>[0]) => {
      if (!runtime || !config) return undefined
      const source = readTarget(runtime.entityStore, config.kind, entityId, SLOT_FOR_ROLE[image.role ?? 'main'])
      return source && runtime.assetStore.url(source.assetId) === image.url ? {
        target: { kind: config.kind, entityId, assetId: source.assetId },
        maxReferences: capabilities?.maxReferences ?? 1,
      } : undefined
    },
    dialog: runtime && target && (
      <ImageInpaintDialog
        key={target.assetId}
        id={entityId}
        imageUrl={runtime.assetStore.url(target.assetId)}
        assetStore={runtime.assetStore}
        referenceTarget={{ kind: target.binding.entity, entityId, assetId: target.assetId }}
        maxReferences={capabilities?.maxReferences ?? 1}
        onClose={close}
        onApply={async (submission) => {
          await submit(target, submission)
          close()
        }}
      />
    ),
  }
}
