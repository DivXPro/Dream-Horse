import type { DramaResourceRef, DramaResourceTarget } from '@dreamloom/script-core'
import type { TFunction } from 'i18next'
import type { AppRuntime } from '../runtime.js'

/** Centralised display formatting; all live labels flow through `t` here. */
export type ResourceDisplayText = {
  storyboard: (order: number, heading: string) => string
  scene: (order: number, heading: string) => string
  shot: (order: number) => string
  productionShot: (order: number) => string
  roll: (name: string | undefined, order: number) => string
}

export type ResolvedDramaResource =
  | {
      status: 'ready'
      ref: DramaResourceRef
      label: string
      breadcrumbs: string[]
      target: DramaResourceTarget
    }
  | { status: 'loading'; ref: DramaResourceRef; label: string }
  | { status: 'missing'; ref: DramaResourceRef; label: string }
  | {
      status: 'invalid'
      ref: DramaResourceRef
      label: string
      reason: 'wrong-drama' | 'wrong-parent' | 'unsupported'
    }

export type ResolveOptions = {
  entitiesReady: boolean
  dramaReady?: boolean
  t: TFunction
}

const CRDT_KINDS = new Set<DramaResourceRef['kind']>([
  'drama',
  'episode',
  'scene',
  'storyboard',
  'shot',
  'production-shot',
  'production-roll',
])

const ENTITY_KINDS = new Set<DramaResourceRef['kind']>([
  'character',
  'prop',
  'set',
  'worldbuilding-setting',
])

/** Kinds whose breadcrumbs/targets read the scene projection, which needs the entity dictionary. */
const SCENE_INVOLVING_KINDS = new Set<DramaResourceRef['kind']>([
  'scene',
  'storyboard',
  'shot',
  'production-shot',
  'production-roll',
])

function createDisplayText(t: TFunction): ResourceDisplayText {
  return {
    storyboard: (order, heading) =>
      t('agent.resources.storyboardLabel', { order: order + 1, heading }),
    scene: (order, heading) => t('agent.resources.sceneLabel', { order: order + 1, heading }),
    shot: (order) => t('agent.resources.shotLabel', { order: order + 1 }),
    productionShot: (order) => t('agent.resources.productionShotLabel', { order: order + 1 }),
    roll: (name, order) => {
      const trimmed = name?.trim()
      return trimmed
        ? t('production.roll.customName', { name: trimmed })
        : t('production.roll.defaultName', { index: order + 1 })
    },
  }
}

/**
 * Resolve a stored resource reference against the live session and entity
 * store. Live names, order and parentage win over the stored snapshot, which
 * is only used as a loading/missing fallback.
 */
export function resolveDramaResourceRef(
  ref: DramaResourceRef,
  runtime: AppRuntime,
  options: ResolveOptions,
): ResolvedDramaResource {
  const { entitiesReady, t } = options
  const dramaReady = options.dramaReady ?? true
  const display = createDisplayText(t)
  const snapshotLabel = ref.snapshot.label

  if (ref.dramaId !== undefined && ref.dramaId !== runtime.dramaId) {
    return { status: 'invalid', ref, label: snapshotLabel, reason: 'wrong-drama' }
  }

  const needsDrama = CRDT_KINDS.has(ref.kind)
  const needsEntities = ENTITY_KINDS.has(ref.kind) || SCENE_INVOLVING_KINDS.has(ref.kind)
  if (needsDrama && !dramaReady) {
    return { status: 'loading', ref, label: snapshotLabel }
  }
  if (needsEntities && !entitiesReady) {
    return { status: 'loading', ref, label: snapshotLabel }
  }

  switch (ref.kind) {
    case 'stage-object':
      if (!ref.sceneId) return { status: 'invalid', ref, label: snapshotLabel, reason: 'wrong-parent' }
      return {
        status: 'ready',
        ref,
        label: snapshotLabel,
        breadcrumbs: [],
        target: { view: 'stageEditor', sceneId: ref.sceneId },
      }
    case 'drama': {
      // There is no navigation descriptor for a whole drama in the current
      // target union; keep it non-navigating rather than inventing a view.
      return {
        status: 'invalid',
        ref,
        label: runtime.dramaName ?? snapshotLabel,
        reason: 'unsupported',
      }
    }
    case 'episode': {
      const title = runtime.session.getEpisodeTitle(ref.id)
      if (title === undefined) return { status: 'missing', ref, label: snapshotLabel }
      return {
        status: 'ready',
        ref,
        label: title,
        breadcrumbs: [],
        target: { view: 'script', episodeId: ref.id },
      }
    }
    case 'scene':
    case 'storyboard': {
      const scene = runtime.session.getSceneDisplay(ref.id)
      if (!scene) return { status: 'missing', ref, label: snapshotLabel }
      const storyboard = ref.kind === 'storyboard'
      const label = storyboard
        ? display.storyboard(scene.order, scene.headingText)
        : display.scene(scene.order, scene.headingText)
      const target: DramaResourceTarget = storyboard
        ? { view: 'storyboard', episodeId: scene.episodeId, sceneId: scene.id, tab: 'canvas' }
        : { view: 'script', episodeId: scene.episodeId, sceneId: scene.id }
      return {
        status: 'ready',
        ref,
        label,
        breadcrumbs: storyboard ? [display.scene(scene.order, scene.headingText)] : [],
        target,
      }
    }
    case 'shot': {
      const shot = runtime.session.getShot(ref.id)
      if (!shot) return { status: 'missing', ref, label: snapshotLabel }
      const scene = runtime.session.getSceneDisplay(shot.sceneId)
      if (!scene) return { status: 'invalid', ref, label: snapshotLabel, reason: 'wrong-parent' }
      const siblings = runtime.session.getShotsByScene(shot.sceneId)
      const order = siblings.findIndex((item) => item.id === shot.id)
      const target: DramaResourceTarget = {
        view: 'storyboard',
        episodeId: scene.episodeId,
        sceneId: shot.sceneId,
        tab: 'canvas',
        focusId: shot.id,
      }
      return {
        status: 'ready',
        ref,
        label: display.shot(order),
        breadcrumbs: [display.scene(scene.order, scene.headingText)],
        target,
      }
    }
    case 'production-roll': {
      const roll = runtime.session.getProductionRoll(ref.id)
      if (!roll) return { status: 'missing', ref, label: snapshotLabel }
      const scene = runtime.session.getSceneDisplay(roll.sceneId)
      if (!scene) return { status: 'invalid', ref, label: snapshotLabel, reason: 'wrong-parent' }
      const siblings = runtime.session.getProductionRollsByScene(roll.sceneId)
      const order = siblings.findIndex((item) => item.id === roll.id)
      const target: DramaResourceTarget = {
        view: 'production',
        episodeId: scene.episodeId,
        sceneId: roll.sceneId,
        focusId: roll.id,
      }
      return {
        status: 'ready',
        ref,
        label: display.roll(roll.name, order),
        breadcrumbs: [display.scene(scene.order, scene.headingText)],
        target,
      }
    }
    case 'production-shot': {
      const shot = runtime.session.getProductionShot(ref.id)
      if (!shot) return { status: 'missing', ref, label: snapshotLabel }
      const rollId = shot.rollId
      if (!rollId) return { status: 'invalid', ref, label: snapshotLabel, reason: 'wrong-parent' }
      const roll = runtime.session.getProductionRoll(rollId)
      if (!roll) return { status: 'invalid', ref, label: snapshotLabel, reason: 'wrong-parent' }
      if (roll.sceneId !== shot.sceneId) {
        return { status: 'invalid', ref, label: snapshotLabel, reason: 'wrong-parent' }
      }
      const scene = runtime.session.getSceneDisplay(roll.sceneId)
      if (!scene) return { status: 'invalid', ref, label: snapshotLabel, reason: 'wrong-parent' }
      const shotSiblings = runtime.session.getProductionShotsByRoll(rollId)
      const order = shotSiblings.findIndex((item) => item.id === shot.id)
      const rollSiblings = runtime.session.getProductionRollsByScene(roll.sceneId)
      const rollOrder = rollSiblings.findIndex((item) => item.id === roll.id)
      const target: DramaResourceTarget = {
        view: 'production',
        episodeId: scene.episodeId,
        sceneId: roll.sceneId,
        focusId: shot.id,
      }
      return {
        status: 'ready',
        ref,
        label: display.productionShot(order),
        breadcrumbs: [
          display.scene(scene.order, scene.headingText),
          display.roll(roll.name, rollOrder),
        ],
        target,
      }
    }
    case 'character': {
      const character = runtime.entityStore.getCharacter(ref.id)
      if (!character) return { status: 'missing', ref, label: snapshotLabel }
      const target: DramaResourceTarget = { view: 'characters', focusId: character.id }
      return { status: 'ready', ref, label: character.name, breadcrumbs: [], target }
    }
    case 'prop': {
      const prop = runtime.entityStore.getProp(ref.id)
      if (!prop) return { status: 'missing', ref, label: snapshotLabel }
      const target: DramaResourceTarget = { view: 'props', focusId: prop.id }
      return { status: 'ready', ref, label: prop.name, breadcrumbs: [], target }
    }
    case 'set': {
      const set = runtime.entityStore.getSet(ref.id)
      if (!set) return { status: 'missing', ref, label: snapshotLabel }
      const target: DramaResourceTarget = { view: 'sets', focusId: set.id }
      return { status: 'ready', ref, label: set.name, breadcrumbs: [], target }
    }
    case 'worldbuilding-setting': {
      const setting = runtime.entityStore.getWorldbuildingSetting(ref.id)
      if (!setting) return { status: 'missing', ref, label: snapshotLabel }
      const target: DramaResourceTarget = { view: 'worldbuilding', focusId: setting.id }
      return { status: 'ready', ref, label: setting.name, breadcrumbs: [], target }
    }
    default: {
      // Defensive: a future kind (or a test-only cast) must never fall through
      // and leave the caller with `undefined`.
      return { status: 'invalid', ref, label: snapshotLabel, reason: 'unsupported' }
    }
  }
}
