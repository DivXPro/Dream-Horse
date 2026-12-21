import { useContext, useState } from 'react'
import { PaintBrush } from '@phosphor-icons/react'
import { characterLookJobRefId, type EntityStore, type ImageModelSelection } from '@dreamloom/script-core'
import { ImageOverlayButton } from '@/components/ui/icon-tooltip'
import { useTranslation } from '@/i18n'
import { UiError } from '@/i18n/ui-error.js'
import { characterLookAssetId } from '../entities/character-look.js'
import type { ImageGenModelDefaults, ResourceImageBinding, ImageGenTargetType } from '../imagegen/api.js'
import { filterImageModels, imageModelRequest, resolveImageModel } from '../imagegen/model-selection.js'
import type { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { waitForImageJob } from '../imagegen/waitForImageJob.js'
import type { MediaRole } from '../media-library/api.js'
import { AppRuntimeContext } from '../runtime.js'
import { ImageModelControl } from '../production/ImageModelControl.js'
import type { ImagePreviewEdit } from './ImageArea.js'
import { ImageInpaintDialog, type ImageInpaintDialogSubmission } from './ImageInpaintDialog.js'

export type EntityCardInpaintConfig = {
  kind: ResourceImageBinding['entity']
  jobs: Pick<ReturnType<typeof useImageGenJobs>, 'createJob' | 'createEntityJob' | 'createLookJob' | 'providers' | 'defaultProvider'> & {
    modelDefaults?: ImageGenModelDefaults
  }
}

export type EntityImageSlot = 'main' | 'reference' | 'three_view' | 'top' | 'multi'
type ImageSlot = EntityImageSlot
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

export function useEntityImageInpaint(entityId: string, config: EntityCardInpaintConfig | undefined, busyTitle?: string, returnFocus?: React.RefObject<HTMLButtonElement | null>) {
  const runtime = useContext(AppRuntimeContext)
  const { t } = useTranslation()
  const [target, setTarget] = useState<InpaintTarget | null>(null)
  const [chosenModel, setChosenModel] = useState<ImageModelSelection>()
  const imageGen = runtime?.imageGen
  const configuredModel = config?.jobs.modelDefaults?.edit ?? config?.jobs.modelDefaults?.generation
  const editProviders = filterImageModels(config?.jobs.providers ?? [], (capabilities) =>
    capabilities.modes.includes('edit') && capabilities.maxReferences > 0)
  const maskProviders = filterImageModels(editProviders, (capabilities) => capabilities.supports.mask)
  const defaultProvider = configuredModel?.provider ?? config?.jobs.defaultProvider ?? null
  const selection = chosenModel ?? (configuredModel && resolveImageModel(editProviders, defaultProvider, configuredModel).available
    ? configuredModel
    : undefined)
  const resolved = resolveImageModel(editProviders, defaultProvider, selection)
  const capabilities = resolved.capabilities
  const renderModel = (disabled: boolean) => (
    <ImageModelControl
      providers={editProviders}
      defaultProvider={defaultProvider}
      selection={selection}
      onChange={setChosenModel}
      disabled={disabled}
      showModelName
      searchable
      className="[&_button]:max-w-full"
    />
  )

  const renderButton = (slot: ImageSlot) => {
    if (!runtime || !imageGen || !config) return null
    const source = readTarget(runtime.entityStore, config.kind, entityId, slot)
    if (!source) return null
    const supported = maskProviders.length > 0
    return (
      <ImageOverlayButton
        label={t('production.nodes.inpaint')}
        title={busyTitle ?? t(supported ? 'production.nodes.inpaint' : 'production.nodes.inpaintUnsupported')}
        tooltip={busyTitle}
        disabled={!supported || busyTitle !== undefined}
        onClick={(event) => {
          event.stopPropagation()
          if (!capabilities?.supports.mask) {
            const model = resolveImageModel(maskProviders, defaultProvider)
            const request = imageModelRequest(model)
            if (request.provider && request.model) setChosenModel({ provider: request.provider, model: request.model })
          }
          setTarget(source)
        }}
      >
        <PaintBrush />
      </ImageOverlayButton>
    )
  }

  const menuAction = (slot: ImageSlot) => {
    if (!runtime || !imageGen || !config) return undefined
    const source = readTarget(runtime.entityStore, config.kind, entityId, slot)
    if (!source) return undefined
    const supported = maskProviders.length > 0
    return {
      disabled: !supported || busyTitle !== undefined,
      title: busyTitle ?? t(supported ? 'production.nodes.inpaint' : 'production.nodes.inpaintUnsupported'),
      onClick: () => {
        if (!capabilities?.supports.mask) {
          const model = resolveImageModel(maskProviders, defaultProvider)
          const request = imageModelRequest(model)
          if (request.provider && request.model) setChosenModel({ provider: request.provider, model: request.model })
        }
        setTarget(source)
      },
    }
  }

  const close = () => setTarget((current) => current === target ? null : current)
  const submit = async (
    source: InpaintTarget, { prompt, size, prepareBody }: ImageInpaintDialogSubmission, model = selection,
  ) => {
    const request = resolveImageModel(editProviders, defaultProvider, model)
    if (!runtime || !imageGen || !config || !request.available) throw new UiError('production.nodes.inpaintUnsupported')
    const { entityStore } = runtime
    const { assetId, slot, binding, targetAssetType, refId } = source
    const job = await config.jobs.createJob({
      ...imageModelRequest(request), prompt, mode: 'edit', targetAssetType, refId, binding, referenceAssetIds: [assetId], size,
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
    if (!runtime || !imageGen || !config || editProviders.length === 0) return undefined
    const slot = SLOT_FOR_ROLE[image.role ?? 'main']
    const source = readTarget(runtime.entityStore, config.kind, entityId, slot)
    if (!source || runtime.assetStore.url(source.assetId) !== image.url) return undefined

    return async ({ prompt, mask, width, height, referenceAssetIds, model }) => {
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
      }, model)
    }
  }

  const renderEditor = (source: InpaintTarget, onClose: () => void, onSuccess = onClose, fromAdvanced = false) => runtime && (
    <ImageInpaintDialog
      key={source.assetId}
      id={entityId}
      imageUrl={runtime.assetStore.url(source.assetId)}
      assetStore={runtime.assetStore}
      referenceTarget={{ kind: source.binding.entity, entityId, assetId: source.assetId }}
      maxReferences={capabilities?.maxReferences ?? 1}
      modelControl={renderModel}
      maskSupported={capabilities?.supports.mask === true}
      modelAvailable={resolved.available}
      fromAdvanced={fromAdvanced}
      {...(!fromAdvanced && returnFocus ? { returnFocus } : {})}
      onClose={onClose}
      onApply={async (submission) => {
        await submit(source, submission)
        onSuccess()
      }}
    />
  )

  return {
    renderButton,
    menuAction,
    resolvePreviewEdit,
    modelSelection: selection,
    modelAvailable: resolved.available,
    maskSupported: capabilities?.supports.mask === true,
    renderModel,
    resolveEditor(slot: ImageSlot) {
      const source = runtime && imageGen && config && editProviders.length && readTarget(runtime.entityStore, config.kind, entityId, slot)
      return source ? (onClose: () => void, onSuccess: () => void) => renderEditor(source, onClose, onSuccess, true) : undefined
    },
    resolvePreviewReferences: (image: Parameters<ImagePreviewEdit['resolve']>[0]) => {
      if (!runtime || !config) return undefined
      const source = readTarget(runtime.entityStore, config.kind, entityId, SLOT_FOR_ROLE[image.role ?? 'main'])
      return source && runtime.assetStore.url(source.assetId) === image.url ? {
        target: { kind: config.kind, entityId, assetId: source.assetId },
        maxReferences: capabilities?.maxReferences ?? 1,
      } : undefined
    },
    dialog: target && renderEditor(target, close),
  }
}
