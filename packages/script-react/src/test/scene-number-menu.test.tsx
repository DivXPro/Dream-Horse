import { describe, expect, it } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import {
  DEFAULT_FORMAT_CONFIG,
  createDramaSession,
  seedFeatureFilm,
} from '@dreamloom/script-core'
import type { SceneId } from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('scene-number OMITTED menu', () => {
  it('toggles a scene to omitted via the scene-number menu and restores it', async () => {
    const session = createDramaSession(seedFeatureFilm())
    session.setFormatConfig({ ...DEFAULT_FORMAT_CONFIG, showSceneNumbers: true })
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    const secondSceneNo = () =>
      editor.view.dom.querySelectorAll('.dl-scene-no')[1] as HTMLElement
    expect(secondSceneNo().textContent).toBe('2.')

    // 点击场号 → 菜单 → 标记为 OMITTED。
    fireEvent.click(secondSceneNo())
    fireEvent.click(await screen.findByText('标记为 OMITTED'))
    await nextTick()
    expect(session.getScene('scene_002' as SceneId)?.status).toBe('omitted')
    expect(secondSceneNo().textContent).toBe('OMITTED')

    // 再点一次 → 取消 OMITTED,场号恢复(回到 draft)。
    fireEvent.click(secondSceneNo())
    fireEvent.click(await screen.findByText('取消 OMITTED'))
    await nextTick()
    expect(session.getScene('scene_002' as SceneId)?.status).toBe('draft')
    expect(secondSceneNo().textContent).toBe('2.')

    editor.destroy()
  })

  it('renders a plain (non-interactive) scene number when numbers are hidden', async () => {
    const session = createDramaSession(seedFeatureFilm())
    session.setFormatConfig({ ...DEFAULT_FORMAT_CONFIG, minimal: true })
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    const number = editor.view.dom.querySelector('.dl-scene-no') as HTMLElement
    expect(number.hidden).toBe(true)
    expect(number.getAttribute('role')).toBeNull()

    editor.destroy()
  })
})
