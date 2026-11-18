import type { ReactElement, ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { DramaResourceRefPart, SceneProjection, Shot } from '@dreamloom/script-core'
import { initI18n } from '../i18n/index.js'
import { en } from '../i18n/locales/en.js'
import { ru } from '../i18n/locales/ru.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { createTestRuntime } from '../../test/helpers.js'
import { DramaResourceTagGroup } from './DramaResourceTag.js'
import { groupDramaResourceRefParts } from './resource-ref.js'

afterEach(cleanup)

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

function Harness({ runtime, children }: { runtime: AppRuntime; children: ReactNode }) {
  return <AppRuntimeContext.Provider value={runtime}>{children}</AppRuntimeContext.Provider>
}

function renderWithAppRuntime(runtime: AppRuntime, ui: ReactElement) {
  return render(<Harness runtime={runtime}>{ui}</Harness>)
}

function setupShots(count: number) {
  const runtime = createTestRuntime()
  const episodeId = runtime.session.getEpisodeIds()[0]!
  const scene = runtime.session.getSceneProjection(runtime.entityStore, 'scene_001')!
  const shots: Shot[] = []
  for (let index = 1; index <= count; index += 1) {
    shots.push({
      id: `shot_${index}`,
      episodeId,
      sceneId: scene.sceneId,
      order: index - 1,
      description: `镜头 ${index}`,
      createdAt: index,
    })
  }
  for (const shot of shots) runtime.session.upsertShot(shot)
  return { runtime, scene }
}

function shotPart(
  scene: SceneProjection,
  id: string,
  snapshotLabel: string,
  groupId = 'g1',
): DramaResourceRefPart {
  return {
    type: 'data-resource-ref',
    data: {
      role: 'context',
      groupId,
      ref: {
        v: 1,
        kind: 'shot',
        id,
        episodeId: scene.episodeId,
        sceneId: scene.sceneId,
        snapshot: { label: snapshotLabel },
      },
    },
  }
}

function fourShotParts(scene: SceneProjection, groupId = 'g1'): DramaResourceRefPart[] {
  return [1, 2, 3, 4].map((index) => shotPart(scene, `shot_${index}`, `旧镜头 ${index}`, groupId))
}

describe('DramaResourceTagGroup', () => {
  test('folds after three tags and expands/collapses on click', async () => {
    const { runtime, scene } = setupShots(4)
    const onNavigate = vi.fn()
    renderWithAppRuntime(
      runtime,
      <DramaResourceTagGroup messageId="message-1" parts={fourShotParts(scene)} onNavigate={onNavigate} />,
    )
    await act(async () => {})

    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(3)
    expect(screen.queryByText('镜头 4')).not.toBeInTheDocument()

    const expand = screen.getByRole('button', { name: '展开其余 1 个资源标签' })
    expect(expand).toHaveAttribute('aria-expanded', 'false')
    const listId = expand.getAttribute('aria-controls')
    expect(listId).toBeTruthy()
    expect(document.getElementById(listId!)).not.toBeNull()

    fireEvent.click(expand)
    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(4)
    const collapse = screen.getByRole('button', { name: '收起资源标签' })
    expect(collapse).toHaveAttribute('aria-expanded', 'true')
    expect(collapse).toHaveAttribute('aria-controls', listId!)

    fireEvent.click(collapse)
    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(3)
  })

  test('three tags render without a fold button', async () => {
    const { runtime, scene } = setupShots(3)
    renderWithAppRuntime(
      runtime,
      <DramaResourceTagGroup
        messageId="message-1"
        parts={[1, 2, 3].map((index) => shotPart(scene, `shot_${index}`, `旧镜头 ${index}`))}
        onNavigate={vi.fn()}
      />,
    )
    await act(async () => {})

    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(3)
    expect(screen.queryByRole('button', { name: /展开其余/ })).toBeNull()
    expect(screen.queryByRole('button', { name: '收起资源标签' })).toBeNull()
  })

  test('a missing ref shows its snapshot and unavailable state without navigating', async () => {
    const { runtime, scene } = setupShots(0)
    const onNavigate = vi.fn()
    renderWithAppRuntime(
      runtime,
      <DramaResourceTagGroup
        messageId="message-1"
        parts={[shotPart(scene, 'shot_missing', '旧镜头')]}
        onNavigate={onNavigate}
      />,
    )
    await act(async () => {})

    const tag = screen.getByTestId('dl-resource-tag')
    expect(tag).toHaveTextContent('旧镜头')
    expect(tag).toHaveAttribute('data-status', 'missing')
    expect(tag).toHaveAttribute('title', '资源已不可用')
    expect(screen.getByText('资源已不可用')).toBeInTheDocument()

    fireEvent.click(tag)
    expect(onNavigate).not.toHaveBeenCalled()
  })

  test('a ready tag click passes its exact target', async () => {
    const { runtime, scene } = setupShots(1)
    const onNavigate = vi.fn()
    renderWithAppRuntime(
      runtime,
      <DramaResourceTagGroup
        messageId="message-1"
        parts={[shotPart(scene, 'shot_1', '旧镜头 1')]}
        onNavigate={onNavigate}
      />,
    )
    await act(async () => {})

    fireEvent.click(screen.getByRole('button', { name: '镜头 1' }))
    expect(onNavigate).toHaveBeenCalledWith({
      view: 'storyboard',
      episodeId: scene.episodeId,
      sceneId: scene.sceneId,
      tab: 'canvas',
      focusId: 'shot_1',
    })
  })

  test('the +N fold button expands and collapses with Enter and Space', async () => {
    const { runtime, scene } = setupShots(4)
    const user = userEvent.setup()
    renderWithAppRuntime(
      runtime,
      <DramaResourceTagGroup messageId="message-1" parts={fourShotParts(scene)} onNavigate={vi.fn()} />,
    )
    await act(async () => {})

    const expand = screen.getByRole('button', { name: '展开其余 1 个资源标签' })
    expand.focus()
    await user.keyboard('{Enter}')
    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(4)

    const collapse = screen.getByRole('button', { name: '收起资源标签' })
    collapse.focus()
    await user.keyboard(' ')
    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(3)
  })

  test('keeps an expanded group open when a new part streams in', async () => {
    const { runtime, scene } = setupShots(5)
    const firstFour = fourShotParts(scene)
    const view = renderWithAppRuntime(
      runtime,
      <DramaResourceTagGroup messageId="message-1" parts={firstFour} onNavigate={vi.fn()} />,
    )
    await act(async () => {})

    fireEvent.click(screen.getByRole('button', { name: '展开其余 1 个资源标签' }))
    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(4)

    const five = [1, 2, 3, 4, 5].map((index) => shotPart(scene, `shot_${index}`, `旧镜头 ${index}`))
    view.rerender(
      <Harness runtime={runtime}>
        <DramaResourceTagGroup messageId="message-1" parts={five} onNavigate={vi.fn()} />
      </Harness>,
    )
    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(5)
  })

  test('separate groups fold and count independently', async () => {
    const { runtime, scene } = setupShots(5)
    const groupA = fourShotParts(scene, 'a')
    const groupB = [1, 2, 3, 4, 5].map((index) => shotPart(scene, `shot_${index}`, `旧镜头 ${index}`, 'b'))
    renderWithAppRuntime(
      runtime,
      <>
        <DramaResourceTagGroup messageId="message-a" parts={groupA} onNavigate={vi.fn()} />
        <DramaResourceTagGroup messageId="message-b" parts={groupB} onNavigate={vi.fn()} />
      </>,
    )
    await act(async () => {})

    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(6)

    fireEvent.click(screen.getByRole('button', { name: '展开其余 1 个资源标签' }))
    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(7)
    expect(screen.getByRole('button', { name: '展开其余 2 个资源标签' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )

    fireEvent.click(screen.getByRole('button', { name: '展开其余 2 个资源标签' }))
    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(9)
    expect(screen.getAllByRole('button', { name: '收起资源标签' })).toHaveLength(2)
  })
})

describe('locale pluralization', () => {
  test('Russian expandMore uses the correct plural form for 1, 2-4, 5+, 0 and 11-14', async () => {
    const i18n = i18next.createInstance()
    await i18n.init({
      lng: 'ru',
      fallbackLng: 'ru',
      interpolation: { escapeValue: false },
      resources: { ru: { translation: ru } },
    })

    expect(i18n.t('agent.resources.expandMore', { count: 1 })).toBe('Показать ещё 1 тег ресурса')
    expect(i18n.t('agent.resources.expandMore', { count: 2 })).toBe('Показать ещё 2 тега ресурса')
    expect(i18n.t('agent.resources.expandMore', { count: 4 })).toBe('Показать ещё 4 тега ресурса')
    expect(i18n.t('agent.resources.expandMore', { count: 5 })).toBe('Показать ещё 5 тегов ресурса')
    expect(i18n.t('agent.resources.expandMore', { count: 0 })).toBe('Показать ещё 0 тегов ресурса')
    expect(i18n.t('agent.resources.expandMore', { count: 11 })).toBe('Показать ещё 11 тегов ресурса')
    expect(i18n.t('agent.resources.expandMore', { count: 14 })).toBe('Показать ещё 14 тегов ресурса')
    expect(i18n.t('agent.resources.expandMore', { count: 21 })).toBe('Показать ещё 21 тег ресурса')
  })

  test('English expandMore is singular at count 1 and plural above it', async () => {
    const i18n = i18next.createInstance()
    await i18n.init({
      lng: 'en',
      fallbackLng: 'en',
      interpolation: { escapeValue: false },
      resources: { en: { translation: en } },
    })

    expect(i18n.t('agent.resources.expandMore', { count: 1 })).toBe('Expand 1 more resource tag')
    expect(i18n.t('agent.resources.expandMore', { count: 2 })).toBe('Expand 2 more resource tags')
  })
})

describe('groupDramaResourceRefParts', () => {
  const refPart = (
    groupId: string,
    role: 'context' | 'result',
    kind: 'character' | 'location' | 'prop',
    id: string,
  ): unknown => ({
    type: 'data-resource-ref',
    data: {
      role,
      groupId,
      ref: { v: 1, kind, id, snapshot: { label: 'x' } },
    },
  })

  test('combines adjacent same-group parts and preserves first occurrence order', () => {
    const groups = groupDramaResourceRefParts([
      refPart('a', 'context', 'character', 'c1'),
      refPart('a', 'context', 'location', 'l1'),
      refPart('b', 'result', 'prop', 'p1'),
    ])

    expect(groups).toHaveLength(2)
    expect(groups[0]).toMatchObject({ groupId: 'a', role: 'context' })
    expect(groups[0]!.parts).toHaveLength(2)
    expect(groups[1]).toMatchObject({ groupId: 'b', role: 'result' })
    expect(groups[1]!.parts).toHaveLength(1)
  })

  test('non-ref parts break adjacent groups', () => {
    const groups = groupDramaResourceRefParts([
      refPart('a', 'context', 'character', 'c1'),
      { type: 'text', text: '中间' },
      refPart('a', 'context', 'location', 'l1'),
    ])

    expect(groups).toHaveLength(2)
    expect(groups.map((group) => group.parts.length)).toEqual([1, 1])
  })

  test('same group with different roles stays separate', () => {
    const groups = groupDramaResourceRefParts([
      refPart('a', 'context', 'character', 'c1'),
      refPart('a', 'result', 'location', 'l1'),
    ])

    expect(groups).toHaveLength(2)
    expect(groups[0]).toMatchObject({ groupId: 'a', role: 'context' })
    expect(groups[1]).toMatchObject({ groupId: 'a', role: 'result' })
  })

  test('empty input produces no groups', () => {
    expect(groupDramaResourceRefParts([])).toEqual([])
  })
})
