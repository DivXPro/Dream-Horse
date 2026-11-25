import { Package, Park, Users } from '@phosphor-icons/react'
import { characterLookJobRefId } from '@dreamloom/script-core'
import { useTranslation } from '@/i18n'
import {
  ProductionEntityCard,
  productionEntityMeta,
  type ProductionEntityRef,
} from './ProductionEntityCard.js'
import { useProductionFlow } from './flow-context.js'
import type { AgentNodeReference } from '../agent/prompt-request.js'
import { FlowNodeFrame } from './FlowNodeFrame.js'
import { FlowSourceHandle } from './NodePorts.js'

function EntityFlowNodeShell({
  testId,
  children,
  selected,
  agentReference,
  onRemove,
  entityRef,
}: {
  testId: string
  children: React.ReactNode
  selected?: boolean | undefined
  agentReference: AgentNodeReference
  onRemove(): void
  entityRef: ProductionEntityRef
}) {
  const { t } = useTranslation()
  const titleIcon =
    entityRef.kind === 'character' ? (
      <Users className="size-3.5" />
    ) : entityRef.kind === 'set' ? (
      <Park className="size-3.5" />
    ) : (
      <Package className="size-3.5" />
    )
  return (
    <FlowNodeFrame
      testId={testId}
      className="w-80"
      selected={selected}
      agentReference={agentReference}
      onRemove={onRemove}
      title={entityRef.entity.name}
      titleIcon={titleIcon}
      titleMeta={productionEntityMeta(entityRef, t)}
    >
      {children}
      <FlowSourceHandle />
    </FlowNodeFrame>
  )
}

/** 场景参考节点:画布内只读阅览卡,编辑与生图仍在场景总览完成。 */
export function SetFlowNode({
  data,
  selected,
}: {
  data: { setId: string }
  selected?: boolean | undefined
}) {
  const { entityStore, assetStore, scene, currentRoll, removeNode, imageGen } = useProductionFlow()
  const set = entityStore.getSet(data.setId)
  if (!set) return null
  return (
    <EntityFlowNodeShell
      testId={`flow-set-${set.id}`}
      selected={selected}
      agentReference={{
        type: 'production-node',
        nodeType: 'set',
        label: set.name,
        entityId: set.id,
        episodeId: scene.episodeId,
        sceneId: scene.sceneId,
        rollId: currentRoll.roll.id,
      }}
      onRemove={() => removeNode(`set:${set.id}`)}
      entityRef={{ kind: 'set', entity: set }}
    >
      <ProductionEntityCard
        kind="set"
        entity={set}
        assetStore={assetStore}
        generationStatus={imageGen?.stateForRef(set.id).activeJob?.status}
      />
    </EntityFlowNodeShell>
  )
}

/** 角色参考节点:画布内只读阅览卡,可查看形象、定妆照与三视图。 */
export function CharacterFlowNode({
  data,
  selected,
}: {
  data: { characterId: string }
  selected?: boolean | undefined
}) {
  const { entityStore, assetStore, scene, currentRoll, removeNode, imageGen } = useProductionFlow()
  const character = entityStore.getCharacter(data.characterId)
  if (!character) return null
  const imageJob = imageGen?.stateForRef(character.id).activeJob
    ?? imageGen?.stateForRef(characterLookJobRefId(character.id)).activeJob
  return (
    <EntityFlowNodeShell
      testId={`flow-character-${character.id}`}
      selected={selected}
      agentReference={{
        type: 'production-node',
        nodeType: 'character',
        label: character.name,
        entityId: character.id,
        episodeId: scene.episodeId,
        sceneId: scene.sceneId,
        rollId: currentRoll.roll.id,
      }}
      onRemove={() => removeNode(`character:${character.id}`)}
      entityRef={{ kind: 'character', entity: character }}
    >
      <ProductionEntityCard
        kind="character"
        entity={character}
        assetStore={assetStore}
        generationStatus={imageJob?.status}
      />
    </EntityFlowNodeShell>
  )
}

/** 道具参考节点:画布内只读阅览卡,编辑与生图仍在道具总览完成。 */
export function PropFlowNode({
  data,
  selected,
}: {
  data: { propId: string }
  selected?: boolean | undefined
}) {
  const { entityStore, assetStore, scene, currentRoll, removeNode, imageGen } = useProductionFlow()
  const prop = entityStore.getProp(data.propId)
  if (!prop) return null
  return (
    <EntityFlowNodeShell
      testId={`flow-prop-${prop.id}`}
      selected={selected}
      agentReference={{
        type: 'production-node',
        nodeType: 'prop',
        label: prop.name,
        entityId: prop.id,
        episodeId: scene.episodeId,
        sceneId: scene.sceneId,
        rollId: currentRoll.roll.id,
      }}
      onRemove={() => removeNode(`prop:${prop.id}`)}
      entityRef={{ kind: 'prop', entity: prop }}
    >
      <ProductionEntityCard
        kind="prop"
        entity={prop}
        assetStore={assetStore}
        generationStatus={imageGen?.stateForRef(prop.id).activeJob?.status}
      />
    </EntityFlowNodeShell>
  )
}
