import type { StageSceneSummary } from '@dreamloom/script-core'
import { useTranslation } from '@/i18n'
import { StageScenePicker, useStageSceneOptions } from '../stage/StageScenePicker.js'
import { useProductionFlow } from './flow-context.js'
import type { CanvasPoint } from './card-placement.js'

export function ProductionStagePicker({ onClose, onSelect, getPosition }: {
  onClose(): void
  onSelect(nodeId: string, existing: boolean): void
  getPosition(): CanvasPoint | undefined
}) {
  const { t } = useTranslation()
  const { currentRoll: { roll }, session } = useProductionFlow()
  const options = useStageSceneOptions()

  function selectStage(scene: StageSceneSummary) {
    const latest = session.getProductionRoll(roll.id)
    if (!latest) return
    const nodeId = `stage:${scene.id}`
    const existing = latest.stageNodes?.some((node) => node.id === scene.id) === true
    if (!existing) {
      const position = getPosition()
      session.upsertProductionRoll({
        ...latest,
        stageNodes: [...(latest.stageNodes ?? []), { id: scene.id, name: scene.name, createdAt: Date.now() }],
        ...(position ? { nodePositions: { ...latest.nodePositions, [nodeId]: position } } : {}),
      })
    }
    onSelect(nodeId, existing)
  }

  return (
    <StageScenePicker
      title={t('production.media.addStage')}
      description={t('production.media.pickStage')}
      options={options}
      onClose={onClose}
      onSelect={selectStage}
      statusFor={(id) => roll.stageNodes?.some((node) => node.id === id) ? t('production.media.locateStage') : undefined}
    />
  )
}
