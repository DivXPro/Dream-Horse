import { beforeAll, describe, expect, test } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import i18next from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import type { DramaResourceRefPart, Shot } from '@dreamloom/script-core'
import { AppRuntimeContext } from '../runtime.js'
import { createTestRuntime } from '../../test/helpers.js'
import { useDramaResources } from './useDramaResources.js'

let i18n: ReturnType<typeof i18next.createInstance>

beforeAll(async () => {
  i18n = i18next.createInstance()
  await i18n.use(initReactI18next).init({
    lng: 'zh-CN',
    fallbackLng: 'zh-CN',
    interpolation: { escapeValue: false },
    resources: {
      'zh-CN': {
        translation: {
          agent: {
            resources: {
              storyboardLabel: '分镜板 · {{order}}. {{heading}}',
              sceneLabel: '{{order}}. {{heading}}',
              shotLabel: '镜头 {{order}}',
              productionShotLabel: '制片镜头 {{order}}',
            },
          },
          production: {
            roll: {
              customName: '{{name}}',
              defaultName: '胶片 {{index}}',
            },
          },
        },
      },
    },
  })
})

function Probe({ parts }: { parts: readonly DramaResourceRefPart[] }) {
  const resolved = useDramaResources(parts)
  const text = [...resolved.values()].map((item) => `${item.status}:${item.label}`).join('|')
  return <div data-testid="probe">{text}</div>
}

describe('useDramaResources', () => {
  test('rerenders when entities and CRDT shots change', async () => {
    const runtime = createTestRuntime()
    const episodeId = runtime.session.getEpisodeIds()[0]!
    const scene = runtime.session.getSceneProjection(runtime.entityStore, 'scene_001')!
    const shotA: Shot = { id: 'shot_a', episodeId, sceneId: scene.sceneId, order: 0, description: 'a', createdAt: 1 }
    const shotB: Shot = { id: 'shot_b', episodeId, sceneId: scene.sceneId, order: 1, description: 'b', createdAt: 1 }
    runtime.session.upsertShot(shotA)
    runtime.session.upsertShot(shotB)

    const parts: DramaResourceRefPart[] = [
      {
        type: 'data-resource-ref',
        data: {
          role: 'context',
          groupId: 'g1',
          ref: { v: 1, kind: 'character', id: 'character_001', snapshot: { label: '旧角色' } },
        },
      },
      {
        type: 'data-resource-ref',
        data: {
          role: 'context',
          groupId: 'g1',
          ref: {
            v: 1,
            kind: 'shot',
            id: 'shot_a',
            episodeId,
            sceneId: scene.sceneId,
            snapshot: { label: '旧镜头' },
          },
        },
      },
    ]

    render(
      <I18nextProvider i18n={i18n}>
        <AppRuntimeContext.Provider value={runtime}>
          <Probe parts={parts} />
        </AppRuntimeContext.Provider>
      </I18nextProvider>,
    )

    await act(async () => {})
    expect(screen.getByTestId('probe').textContent).toBe('ready:林萧|ready:镜头 1')

    act(() => {
      runtime.entityStore.upsertCharacter({
        ...runtime.entityStore.getCharacter('character_001')!,
        name: '新名字',
      })
    })
    expect(screen.getByTestId('probe').textContent).toBe('ready:新名字|ready:镜头 1')

    act(() => {
      runtime.session.upsertShot({ ...shotA, order: 2 })
    })
    expect(screen.getByTestId('probe').textContent).toBe('ready:新名字|ready:镜头 2')
  })

  test('keys duplicate refs by group and role independently', async () => {
    const runtime = createTestRuntime()
    const part = (groupId: string): DramaResourceRefPart => ({
      type: 'data-resource-ref',
      data: {
        role: 'context',
        groupId,
        ref: { v: 1, kind: 'character', id: 'character_001', snapshot: { label: '旧角色' } },
      },
    })

    render(
      <I18nextProvider i18n={i18n}>
        <AppRuntimeContext.Provider value={runtime}>
          <Probe parts={[part('g1'), part('g2')]} />
        </AppRuntimeContext.Provider>
      </I18nextProvider>,
    )

    await act(async () => {})
    expect(screen.getByTestId('probe').textContent).toBe('ready:林萧|ready:林萧')
  })

  test('does not rerender a storyboard tag when only its shots change', async () => {
    const runtime = createTestRuntime()
    const episodeId = runtime.session.getEpisodeIds()[0]!
    const scene = runtime.session.getSceneProjection(runtime.entityStore, 'scene_001')!
    const part: DramaResourceRefPart = {
      type: 'data-resource-ref',
      data: {
        role: 'context',
        groupId: 'board',
        ref: {
          v: 1,
          kind: 'storyboard',
          id: scene.sceneId,
          episodeId,
          sceneId: scene.sceneId,
          snapshot: { label: '旧分镜板' },
        },
      },
    }
    let renderCount = 0
    function RenderProbe() {
      renderCount += 1
      useDramaResources([part])
      return null
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppRuntimeContext.Provider value={runtime}>
          <RenderProbe />
        </AppRuntimeContext.Provider>
      </I18nextProvider>,
    )
    await act(async () => {})
    const settledRenderCount = renderCount

    act(() => {
      runtime.session.upsertShot({
        id: 'shot_new',
        episodeId,
        sceneId: scene.sceneId,
        order: 0,
        description: '新镜头',
        createdAt: 1,
      })
    })

    expect(renderCount).toBe(settledRenderCount)
  })
})
