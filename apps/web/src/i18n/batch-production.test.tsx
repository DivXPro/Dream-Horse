import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, test } from 'vitest'
import type { Character, ProductionRoll, ProductionShot } from '@dreamloom/script-core'
import { getI18n, initI18n, useTranslation } from './index.js'
import { en } from './locales/en.js'
import { zhCN } from './locales/zh-CN.js'
import { missingShootPrerequisites, rollDisplayName } from '../production/flow-model.js'
import { productionImageReferences } from '../production/image-nodes.js'

function interpolationVars(template: string): string[] {
  return [...template.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]!).sort()
}

function assertSameInterpolationVars(zh: unknown, enValue: unknown, path: string): void {
  if (typeof zh === 'string' && typeof enValue === 'string') {
    expect(interpolationVars(enValue), `${path} 插值变量集合必须与 zh 一致`).toEqual(
      interpolationVars(zh),
    )
    return
  }
  if (zh && enValue && typeof zh === 'object' && typeof enValue === 'object') {
    for (const key of Object.keys(zh)) {
      assertSameInterpolationVars(
        (zh as Record<string, unknown>)[key],
        (enValue as Record<string, unknown>)[key],
        `${path}.${key}`,
      )
    }
    return
  }
  throw new Error(`语言包结构不一致:${path}`)
}

const character = (id: string, over: Partial<Character> = {}): Character =>
  ({
    id,
    name: id,
    ...over,
  }) as Character

const shot = (id: string, over: Partial<ProductionShot> = {}): ProductionShot =>
  ({
    id,
    episodeId: 'episode_1',
    sceneId: 'scene_1',
    rollId: 'proll_1',
    order: 0,
    text: '',
    createdAt: 0,
    ...over,
  }) as ProductionShot

const roll = (id: string, over: Partial<ProductionRoll> = {}): ProductionRoll =>
  ({ id, ...over }) as ProductionRoll

/** 渲染侧把前置条件 label 的 { key, params } 经 t() 展开(生产侧即 nodes.tsx 的做法)。 */
function PrereqList({ input }: { input: Parameters<typeof missingShootPrerequisites>[0] }) {
  const { t } = useTranslation()
  const items = missingShootPrerequisites(input)
  return (
    <ul>
      {items.map((item, index) => {
        const names = item.params?.names
        const params = Array.isArray(names)
          ? { ...item.params, names: names.join(t('production.prereq.nameJoiner')) }
          : item.params
        return <li key={index}>{params ? t(item.key, params) : t(item.key)}</li>
      })}
    </ul>
  )
}

/** 渲染侧把图片参考 label 的 { key, params } 经 t() 展开(生产侧即 nodes.tsx 的做法)。 */
function ImageRefLabels({ roll: current }: { roll: ProductionRoll }) {
  const { t } = useTranslation()
  const refs = productionImageReferences(current)
  return (
    <>
      {refs.map((ref) => (
        <p key={ref.assetId}>
          {ref.label.params ? t(ref.label.key, ref.label.params) : t(ref.label.key)}
        </p>
      ))}
    </>
  )
}

describe('batch B5a production i18n', () => {
  beforeEach(async () => {
    localStorage.clear()
    localStorage.setItem('dreamloom-language', 'zh-CN')
    await initI18n()
  })

  test('en:missingShootPrerequisites 渲染英文原因(含插值与名单连接符)', async () => {
    await getI18n().changeLanguage('en')
    render(
      <PrereqList
        input={{
          locationBound: false,
          characters: [character('char_1')],
          shots: [shot('pshot_1', { durationMs: 500, imageAssetId: 'asset_1' })],
        }}
      />,
    )
    expect(screen.getByText('Bind a scene location')).toBeInTheDocument()
    expect(
      screen.getByText('Characters missing appearance images: char_1'),
    ).toBeInTheDocument()
    expect(screen.getByText('Shot segments under 1s exist')).toBeInTheDocument()

    render(
      <PrereqList
        input={{
          locationBound: true,
          characters: [],
          shots: [],
        }}
      />,
    )
    expect(screen.getByText('At least one production shot')).toBeInTheDocument()
    expect(screen.getByText('At least one shot needs a storyboard image')).toBeInTheDocument()

    render(
      <PrereqList
        input={{
          locationBound: true,
          characters: [],
          shots: [
            shot('pshot_1', { durationMs: 9000, imageAssetId: 'asset_1' }),
            shot('pshot_2', { durationMs: 8000, imageAssetId: 'asset_2' }),
          ],
        }}
      />,
    )
    expect(screen.getByText('Roll duration exceeds the 15s limit')).toBeInTheDocument()
  })

  test('zh-CN:missingShootPrerequisites 回验原中文原因(顿号连接名单)', async () => {
    await getI18n().changeLanguage('zh-CN')
    render(
      <PrereqList
        input={{
          locationBound: false,
          characters: [character('char_1'), character('char_2', { avatarAssetId: 'a' })],
          shots: [],
        }}
      />,
    )
    expect(screen.getByText('绑定场景地点')).toBeInTheDocument()
    expect(screen.getByText('出场角色缺形象图:char_1')).toBeInTheDocument()
    expect(screen.getByText('至少一个制片分镜')).toBeInTheDocument()
    expect(screen.getByText('至少一个分镜有分镜图')).toBeInTheDocument()
  })

  test('imageName label 返回 key+params,en 渲染 Image "{{name}}" 插值语法', async () => {
    const current = roll('proll_1', {
      imageNodes: [
        {
          id: 'pimage_1',
          name: '红色雨伞',
          prompt: '',
          imageAssetId: 'asset_1',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'pimage_2',
          prompt: '',
          imageAssetId: 'asset_2',
          createdAt: 2,
          updatedAt: 2,
        },
      ],
    } as Partial<ProductionRoll> as ProductionRoll)
    const refs = productionImageReferences(current)
    expect(refs[0]!.label).toEqual({
      key: 'production.imageName',
      params: { name: '红色雨伞' },
    })
    expect(refs[1]!.label).toEqual({
      key: 'production.imageDefaultName',
      params: { index: 2 },
    })

    await getI18n().changeLanguage('en')
    const { unmount } = render(<ImageRefLabels roll={current} />)
    expect(screen.getByText('Image "红色雨伞"')).toBeInTheDocument()
    expect(screen.getByText('Image 2')).toBeInTheDocument()
    unmount()

    await getI18n().changeLanguage('zh-CN')
    render(<ImageRefLabels roll={current} />)
    expect(screen.getByText('图片「红色雨伞」')).toBeInTheDocument()
    expect(screen.getByText('图片 2')).toBeInTheDocument()
  })

  test('rollDisplayName 返回 key+params 而非预翻译文本', () => {
    expect(rollDisplayName(roll('proll_1'), 1)).toEqual({
      key: 'production.roll.defaultName',
      params: { index: 1 },
    })
    expect(rollDisplayName(roll('proll_1', { name: '高潮段' }), 2)).toEqual({
      key: 'production.roll.customName',
      params: { name: '高潮段' },
    })
    expect(rollDisplayName(roll('proll_1', { name: '  ' }), 3)).toEqual({
      key: 'production.roll.defaultName',
      params: { index: 3 },
    })
  })

  test('en 语言包模板插值变量集合与 zh 完全一致(production)', () => {
    assertSameInterpolationVars(zhCN.production, en.production, 'production')
  })
})
