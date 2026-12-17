import { createContext, useContext } from 'react'
import type {
  ArtStyle,
  AssetStore,
  Character,
  EntityStore,
  InteractiveAspectRatio,
  Set,
  ProductionRoll,
  ProductionImageNodeId,
  ProductionSettings,
  ProductionShot,
  SceneProduction,
  SceneProjection,
  Shot,
  DramaSession,
} from '@dreamloom/script-core'
import type {
  CreateImageJobBody,
  ImageGenJobDto,
  ImageGenProviderDto,
} from '../imagegen/api.js'
import type { CreateImageJobOptions, RefImageState } from '../imagegen/useImageGenJobs.js'
import type { CreateVideoJobBody, VideoGenJobDto, VideoGenProviderDto, VideoPreflightBody } from '../videogen/api.js'
import type { SceneVideoState } from '../videogen/useVideoGenJobs.js'
import type { RollReferenceEntities } from './flow-model.js'

/** 一卷的画布数据:胶片 + 卷内分镜 + 视频任务状态 + 接力上下文。 */
export type RollFlowModel = {
  roll: ProductionRoll
  /** 场内顺序(1 起),用于默认名「胶片 N」。 */
  index: number
  /** 卷内制片分镜(order 排序)。 */
  shots: ProductionShot[]
  /** 本卷的视频任务视图(版本/进行中/尾帧,旧 job 归到各场第一卷)。 */
  video: SceneVideoState
  /** 尾帧接力素材:全局序列(场 order, 卷 order)上一卷的最新尾帧。 */
  prevLastFrameAssetId: string | null
  /** 全剧第一卷(无上一卷,接力禁用)。 */
  isFirstRoll: boolean
}

/** Everything a flow node needs; provided once by ProductionView. */
export type ProductionFlowContextValue = {
  session: DramaSession
  entityStore: EntityStore
  assetStore: AssetStore
  settings: ProductionSettings
  fixedAspectRatio?: InteractiveAspectRatio | undefined
  artStyles: readonly ArtStyle[]
  scene: SceneProjection
  set: Set | null
  /** 出场角色(本场剧本分镜 mentions 并集,按出场顺序去重)。 */
  characters: Character[]
  /** 本场所有胶片(场内 order 排序),供分镜「移动到胶片」菜单枚举。 */
  allRolls: { roll: ProductionRoll; index: number }[]
  /** 当前选中胶片的画布数据;画布只画这一卷。 */
  currentRoll: RollFlowModel
  /** 本场剧本分镜(添加制片分镜时引用,仅溯源)。 */
  scriptShots: Shot[]
  production: SceneProduction
  nearNodeId: string | null
  connecting: boolean
  inpaintNodeId: ProductionImageNodeId | null
  openInpaint(nodeId: ProductionImageNodeId, assetId: string): void
  closeInpaint(nodeId: ProductionImageNodeId): void
  imageEditorNodeId: ProductionImageNodeId | null
  openImageEditor(nodeId: ProductionImageNodeId): void
  closeImageEditor(): void
  /** 仅从当前胶片画布隐藏素材节点,不删除实体或剧本引用。 */
  removeNode(nodeId: string): void
  /** 把素材节点加入当前胶片(隐藏的同名节点会被恢复),可指定画布坐标。 */
  addNode(nodeId: string, position?: { x: number; y: number }): void
  /** 当前卷可见素材实体 = 显性参考;智能补全只在此集合之外补充。 */
  references: RollReferenceEntities
  /** 制片画布容器;工具栏弹层以此为碰撞边界,越过画布边缘时自动翻转。 */
  canvasElement: HTMLElement | null
  imageGen?:
    | {
        stateForRef(refId: string): RefImageState
        createJob(body: CreateImageJobBody, options?: CreateImageJobOptions): Promise<ImageGenJobDto>
        providers: ImageGenProviderDto[]
        defaultProvider: string | null
      }
    | undefined
  videoGen?:
    | {
        createJob(body: CreateVideoJobBody, options?: { agent?: boolean }): Promise<VideoGenJobDto>
        checkPreflight(body: VideoPreflightBody): Promise<void>
        providersLoaded: boolean
        providers: VideoGenProviderDto[]
        defaultProvider: string | null
      }
    | undefined
}

export const ProductionFlowContext = createContext<ProductionFlowContextValue | null>(null)

type FlowCardInteraction = Pick<ProductionFlowContextValue, 'nearNodeId' | 'connecting' | 'inpaintNodeId'>
export const FlowCardInteractionContext = createContext<FlowCardInteraction>({
  nearNodeId: null, connecting: false, inpaintNodeId: null,
})

export function useFlowCardInteraction(): FlowCardInteraction {
  const production = useContext(ProductionFlowContext)
  const canvas = useContext(FlowCardInteractionContext)
  return production ?? canvas
}

export function useProductionFlow(): ProductionFlowContextValue {
  const value = useContext(ProductionFlowContext)
  if (!value) throw new Error('useProductionFlow must be used inside ProductionFlowContext')
  return value
}
