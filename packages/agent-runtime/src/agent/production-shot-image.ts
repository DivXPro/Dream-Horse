import { createHash } from 'node:crypto'
import { productionShotImageState, productionShotReferenceNodeIds } from '@dreamloom/script-core'
import type { DramaSession, ProductionShot } from '@dreamloom/script-core'
import type { UIMessage } from 'ai'
import { pick } from '../i18n/localized.js'
import type { AgentLocale } from '../i18n/locale.js'

type PendingReplacement = {
  shotId: string
  shotNumber: number
  currentAssetId: string | null
  canvasNodeId?: string
  imageRevision: string
}

export function wiredOpeningAssetId(session: DramaSession, shot: ProductionShot): string | undefined {
  return shot.referenceFrameNodeIds === undefined ? undefined : productionShotImageState(session, shot).assetId
}

export function planProductionShotImage(
  session: DramaSession,
  shot: ProductionShot,
  intent: readonly unknown[],
  confirmedImageRevision: string | undefined,
  offeredRevisions: ReadonlySet<string> | undefined,
): { confirmation: PendingReplacement | undefined; expectedImageRevision: string } {
  const state = productionShotImageState(session, shot)
  const imageRevision = createHash('sha256')
    .update(JSON.stringify([session.dramaId, shot.id, state.revision, intent]))
    .digest('hex')
  const confirmed = confirmedImageRevision === imageRevision && (offeredRevisions?.has(imageRevision) ?? true)
  const [canvasNodeId] = productionShotReferenceNodeIds(shot)
  const confirmation = (state.configured || confirmedImageRevision !== undefined) && !confirmed
    ? {
        shotId: shot.id,
        shotNumber: shot.order + 1,
        currentAssetId: state.assetId ?? null,
        ...(canvasNodeId !== undefined ? { canvasNodeId } : {}),
        imageRevision,
      }
    : undefined
  return { confirmation, expectedImageRevision: state.revision }
}

export function productionShotImageConfirmation<Replacement extends PendingReplacement>(
  rollId: string,
  replacements: readonly Replacement[],
  locale: AgentLocale,
) {
  return {
    status: 'confirmation_required',
    rollId,
    replacements,
    note: pick({
      'zh-CN': '请说明要替换的制片分镜及其图片，询问用户是否同意。结束本轮并等待用户明确确认。确认后以相同参数重试，并在对应项传入 imageRevision 作为 confirmedImageRevision。',
      en: 'Identify the production shots and the proposed image replacements, then ask the user to confirm. End this turn and wait for their explicit approval. After approval, retry with the same inputs and pass each imageRevision as confirmedImageRevision.',
    }, locale),
  } as const
}

export type ProductionShotImagePreparation =
  | ReturnType<typeof productionShotImageConfirmation>
  | { status: 'ready'; expectedImageRevision: string }

export function offeredProductionShotImageRevisions(message: UIMessage | undefined): ReadonlySet<string> {
  const revisions = new Set<string>()
  if (message?.role !== 'assistant') return revisions
  for (const part of message.parts) {
    if (part.type !== 'tool-import_production_sketches' && part.type !== 'tool-update_production_shot'
      && part.type !== 'tool-generate_storyboard_image') continue
    if (part.state !== 'output-available') continue
    const output = part.output as { status?: unknown; replacements?: unknown } | undefined
    if (output?.status !== 'confirmation_required' || !Array.isArray(output.replacements)) continue
    for (const replacement of output.replacements) {
      if (typeof replacement?.imageRevision === 'string') revisions.add(replacement.imageRevision)
    }
  }
  return revisions
}
