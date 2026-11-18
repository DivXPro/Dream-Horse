import type { Character, Location, Prop } from '@dreamloom/script-core'

/**
 * Shared prompt builders + chain conventions for the entity cards (grid
 * views AND the script-editor mention hover card). Kept in one module so the
 * mention card and the overview cards prefill identical prompts and index the
 * same job chains (refId conventions must match for stateForRef to hit).
 */

/**
 * refId conventions for the character image chains: the avatar (形象图) chain
 * indexes jobs by the bare characterId; the 定妆照 chain (single view and its
 * 三视图 follow-up share one job slot) appends a suffix so the two chains
 * never share job state on one card.
 */
export const stylingRefId = (characterId: string) => `${characterId}:styling`

/** 形象图提示词预填:外貌描写优先,兜底名字 + 通用句式。 */
export function avatarPrompt(character: Character): string {
  return character.appearance !== undefined && character.appearance.trim() !== ''
    ? character.appearance
    : `${character.name}的角色形象照`
}

/** 定妆照提示词预填:单人(锁定造型)/ 三视图(追加转绘)两种句式,再拼外貌 + 服化道描述。 */
export function stylingPrompt(character: Character, threeView: boolean): string {
  return [
    threeView
      ? `${character.name}三视图定妆照,同一画面中恰好呈现同一角色的三个完整全身像,从左到右依次为正面、侧面、背面,每个视角独立分区且无重叠,身体完整无裁切,纯色背景,禁止只生成两人或缺失视角`
      : `${character.name}单人定妆照,全身立绘,正面,纯色背景`,
    character.appearance,
    character.look?.stylingNote !== undefined && character.look.stylingNote !== ''
      ? `服化道:${character.look.stylingNote}`
      : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(',')
}

/** 堪景图提示词:场地名 + 描述 + 影片美术风格;多视角沿用同一空间设定。 */
export function locationPrompt(
  location: Location,
  artStyle: string | undefined,
  multiView = false,
): string {
  return [
    multiView
      ? `${location.name}场景多视角堪景空镜(全景、正面、侧面、俯视),保持同一场景的空间布局、建筑风格、材质、光照与关键道具一致`
      : `${location.name}场景堪景空镜`,
    '画面中不出现任何角色，完整展示场地空间与关键环境，布局简洁清晰，避免繁复陈设和遮挡',
    location.description !== undefined && location.description !== ''
      ? location.description
      : undefined,
    artStyle !== undefined && artStyle !== '' ? `${artStyle}风格` : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(',')
}

/** 俯视布局图:以堪景主图为外观锚点,只补齐平面方位与动线信息。 */
export function locationTopViewPrompt(location: Location, artStyle: string | undefined): string {
  return [
    `${location.name}场景俯视布局图，正俯视完整展示场地平面结构、出入口、动线与关键陈设位置，室内使用无顶俯视避免屋顶遮挡`,
    '画面中不出现任何角色，保持堪景主图的空间布局、建筑风格、材质与光照一致，布局简洁清晰，避免繁复陈设和遮挡',
    location.description !== undefined && location.description !== ''
      ? location.description
      : undefined,
    artStyle !== undefined && artStyle !== '' ? `${artStyle}风格` : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(',')
}

/** 道具设定图提示词预填:名称 + 分类 + 描述(有则带上)。 */
export function propPrompt(prop: Prop): string {
  return [
    `${prop.name}道具设定图,单个道具完整展示,纯色背景`,
    prop.category ? `分类:${prop.category}` : undefined,
    prop.description || undefined,
  ]
    .filter((part) => part !== undefined)
    .join(',')
}
