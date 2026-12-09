import { interactiveFrameSize, type InteractiveAspectRatio, type ProductionRoll, type ProductionSettings } from '@dreamloom/script-core'

/** 旧胶片没有参考模式字段，保持 Agent 动态选择的行为缺省。 */
export function rollReferenceMode(roll: ProductionRoll): 'agent' | 'manual' {
  return roll.referenceMode ?? 'agent'
}

/** 旧胶片没有分镜参考开关,保持整卷分镜作为参考的既有行为。 */
export function rollUsesStoryboardReference(roll: ProductionRoll): boolean {
  return roll.useStoryboardReference ?? true
}

/** 拍摄参数逐字段继承共享默认值；空串 artStyle 是本卷显式选择的无风格。 */
export function rollShootSettings(
  roll: ProductionRoll,
  defaults: ProductionSettings,
  fixedAspectRatio?: InteractiveAspectRatio,
): ProductionSettings {
  const settings = { ...defaults }
  if (roll.artStyle !== undefined) settings.artStyle = roll.artStyle
  const aspectRatio = fixedAspectRatio ?? roll.aspectRatio
  if (aspectRatio !== undefined) settings.aspectRatio = aspectRatio
  if (roll.resolution !== undefined) settings.resolution = roll.resolution
  if (roll.provider !== undefined) {
    settings.provider = roll.provider
    delete settings.model
    delete settings.productionLevel
  }
  if (roll.model !== undefined) settings.model = roll.model
  if (roll.productionLevel !== undefined) settings.productionLevel = roll.productionLevel
  return settings
}

/** 拍摄节点画幅到图片实际尺寸的单一映射；adaptive 未规划时安全回落 16:9。 */
export function imageSizeForAspectRatio(
  value: ProductionSettings['aspectRatio'],
): { width: number; height: number } {
  switch (value) {
    case '9:16':
      return interactiveFrameSize(value)
    case '1:1':
      return { width: 1024, height: 1024 }
    case '4:3':
      return { width: 1440, height: 1080 }
    case '3:4':
      return { width: 1080, height: 1440 }
    case '16:9':
    case 'adaptive':
    default:
      return interactiveFrameSize('16:9')
  }
}

/** Landscape media cards grow from the same 20 rem baseline as square cards. */
export function productionPreviewWidth({ width, height }: { width: number; height: number }): string {
  return `${Number((20 * Math.max(1, width / height)).toFixed(4))}rem`
}
