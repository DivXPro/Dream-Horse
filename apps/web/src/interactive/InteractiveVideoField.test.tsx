import { render, screen, within } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import type { InteractiveNode, ProductionRoll } from '@dreamloom/script-core'
import type { AppRuntime } from '../runtime.js'
import { AppRuntimeContext } from '../runtime.js'
import { InteractiveVideoField } from './InteractiveVideoField.js'

function node(id: string, sceneId = `scene-${id}`, assetId?: string): InteractiveNode {
  return { id, name: id, x: 0, y: 0, sceneId, media: { kind: 'video', assetId } }
}

function roll(id: string, sceneId: string, order: number, patch: Partial<ProductionRoll> = {}): ProductionRoll {
  return {
    id,
    episodeId: 'episode',
    sceneId,
    order,
    createdAt: order,
    ...patch,
  } as ProductionRoll
}

function runtime(rollsByScene: Record<string, ProductionRoll[]>) {
  return {
    dramaId: 'ferry',
    session: {
      getProductionRollsByScene: vi.fn((sceneId: string) => rollsByScene[sceneId] ?? []),
      getScene: vi.fn((sceneId: string) => ({
        id: sceneId, episodeId: 'episode', headingBlockId: 'heading', setId: null, order: 0, omitted: false,
      })),
    },
  } as unknown as AppRuntime
}

describe('InteractiveVideoField', () => {
  test('lists only the node scene rolls in production order', () => {
    render(
      <AppRuntimeContext.Provider value={runtime({
        'scene-a': [
          roll('roll-a1', 'scene-a', 0, {
            name: '仓库入口',
            videoSelectedAssetId: 'final-a1',
            videoNodes: [{ id: 'video-a1', name: '版本一', assetId: 'final-a1', createdAt: 1 }],
          }),
          roll('roll-a2', 'scene-a', 1, {
            videoNodes: [
              { id: 'video-a2-old', name: '旧版', assetId: 'old-a2', createdAt: 1 },
              { id: 'video-a2-new', name: '新版', assetId: 'new-a2', createdAt: 2 },
            ],
          }),
        ],
        'scene-b': [roll('roll-b1', 'scene-b', 0, { name: '其他场景' })],
      })}>
        <InteractiveVideoField node={node('first', 'scene-a')} />
      </AppRuntimeContext.Provider>,
    )

    const source = within(screen.getByRole('region', { name: '视频来源' }))
    const items = within(source.getByRole('list', { name: '场次胶卷' })).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('仓库入口')
    expect(items[0]).toHaveTextContent('已选定成片')
    expect(items[1]).toHaveTextContent('胶卷 2')
    expect(items[1]).toHaveTextContent('2 个视频版本')
    expect(source.queryByText('其他场景')).toBeNull()
    expect(source.getByRole('link', { name: '打开制片: 仓库入口' }))
      .toHaveAttribute('href', '#/dramas/ferry/production/episode/scene-a?roll=roll-a1')
    expect(source.getByRole('link', { name: '打开制片: 胶卷 2' }))
      .toHaveAttribute('href', '#/dramas/ferry/production/episode/scene-a?roll=roll-a2')
  })

  test('does not offer manual uploads or project video picking', () => {
    const { container } = render(
      <AppRuntimeContext.Provider value={runtime({})}>
        <InteractiveVideoField node={node('first')} />
      </AppRuntimeContext.Provider>,
    )

    expect(container.querySelector('input[type="file"]')).toBeNull()
    expect(screen.queryByRole('button', { name: /选择项目视频|上传视频|更换视频|移除视频/ })).toBeNull()
    expect(screen.getByText('这个场次还没有制片胶卷。')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '打开制片' }))
      .toHaveAttribute('href', '#/dramas/ferry/production/episode/scene-first')
  })

  test('keeps an old manual binding as a compatibility note', () => {
    render(
      <AppRuntimeContext.Provider value={runtime({})}>
        <InteractiveVideoField node={node('first', 'scene-first', 'legacy-video')} />
      </AppRuntimeContext.Provider>,
    )

    expect(screen.getByRole('status')).toHaveTextContent('旧版手动视频')
  })
})
