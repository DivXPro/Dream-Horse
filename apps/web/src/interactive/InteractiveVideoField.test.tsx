import { act, fireEvent, render, screen } from '@testing-library/react'
import { createDramaSession } from '@dreamloom/script-core'
import type { AssetStore, DramaSnapshot, InteractiveNode } from '@dreamloom/script-core'
import { describe, expect, it, vi } from 'vitest'
import type { AppRuntime } from '../runtime.js'
import { AppRuntimeContext } from '../runtime.js'
import { InteractiveVideoField } from './InteractiveVideoField.js'

function node(id: string, assetId?: string): InteractiveNode {
  return { id, name: id, x: 0, y: 0, sceneId: `scene-${id}`, media: { kind: 'video', assetId } }
}

function runtime(upload: AssetStore['upload'], snapshot?: DramaSnapshot) {
  return {
    dramaId: 'ferry',
    session: createDramaSession(snapshot),
    assetStore: { upload, url: (assetId: string) => `/assets/${assetId}` },
  } as AppRuntime
}

function uploadFile(file: File) {
  fireEvent.change(screen.getByLabelText(/上传视频|更换视频/), { target: { files: [file] } })
}

describe('InteractiveVideoField', () => {
  it('uploads a project video and binds only its returned asset ID', async () => {
    const upload = vi.fn<AssetStore['upload']>().mockResolvedValue({ assetId: 'uploaded' })
    const onChange = vi.fn()
    render(
      <AppRuntimeContext.Provider value={runtime(upload)}>
        <InteractiveVideoField node={node('first')} onChange={onChange} />
      </AppRuntimeContext.Provider>,
    )
    const file = new File(['clip'], 'ferry.mp4', { type: 'video/mp4' })
    await act(async () => uploadFile(file))
    expect(upload).toHaveBeenCalledWith(file, 'production_video')
    expect(onChange).toHaveBeenCalledWith({ kind: 'video', assetId: 'uploaded' })
  })

  it('discards an upload when the inspector switches nodes, even on return to the first node', async () => {
    let finishUpload!: (asset: { assetId: string }) => void
    const upload = vi.fn<AssetStore['upload']>().mockImplementation(
      () => new Promise((resolve) => { finishUpload = resolve }),
    )
    const app = runtime(upload)
    const onChange = vi.fn()
    const field = (id: string) => (
      <AppRuntimeContext.Provider value={app}>
        <InteractiveVideoField node={node(id)} onChange={onChange} />
      </AppRuntimeContext.Provider>
    )
    const { rerender } = render(field('first'))

    uploadFile(new File(['clip'], 'old.mp4', { type: 'video/mp4' }))
    rerender(field('second'))
    rerender(field('first'))
    await act(async () => finishUpload({ assetId: 'stale' }))

    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByText('正在上传视频…')).toBeNull()
  })

  it('leaves the bound clip available if a replacement fails', async () => {
    const upload = vi.fn<AssetStore['upload']>().mockRejectedValue(new Error('network error'))
    const onChange = vi.fn()
    const { container } = render(
      <AppRuntimeContext.Provider value={runtime(upload)}>
        <InteractiveVideoField node={node('first', 'existing')} onChange={onChange} />
      </AppRuntimeContext.Provider>,
    )

    await act(async () => uploadFile(new File(['clip'], 'replacement.mp4', { type: 'video/mp4' })))
    expect(screen.getByRole('alert')).toHaveTextContent('视频上传失败')
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '播放视频' }))
    expect(container.querySelector('video')).toHaveAttribute('src', '/assets/existing')
    fireEvent.click(screen.getByRole('button', { name: '移除视频' }))
    expect(onChange).toHaveBeenCalledWith({ kind: 'video' })
  })

  it('binds a saved project video without uploading it again', async () => {
    const upload = vi.fn<AssetStore['upload']>()
    const onChange = vi.fn()
    const snapshot: DramaSnapshot = {
      dramaId: 'ferry',
      episodes: {},
      productionRolls: {
        'ferry-roll': {
          id: 'ferry-roll', episodeId: 'episode', sceneId: 'warehouse', order: 0, createdAt: 1,
          videoNodes: [{ id: 'video-node', name: '末班渡轮成片', assetId: 'saved-video', createdAt: 1 }],
        },
      },
    }
    render(
      <AppRuntimeContext.Provider value={runtime(upload, snapshot)}>
        <InteractiveVideoField node={node('first', 'existing')} onChange={onChange} />
      </AppRuntimeContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: '选择项目视频' }))
    fireEvent.click(await screen.findByRole('button', { name: '末班渡轮成片' }))

    expect(onChange).toHaveBeenCalledWith({ kind: 'video', assetId: 'saved-video' })
    expect(upload).not.toHaveBeenCalled()
  })

  it('does not restore a clip after the author removes it during a replacement upload', async () => {
    let finishUpload!: (asset: { assetId: string }) => void
    const upload = vi.fn<AssetStore['upload']>().mockImplementation(
      () => new Promise((resolve) => { finishUpload = resolve }),
    )
    const onChange = vi.fn()
    render(
      <AppRuntimeContext.Provider value={runtime(upload)}>
        <InteractiveVideoField node={node('first', 'existing')} onChange={onChange} />
      </AppRuntimeContext.Provider>,
    )
    uploadFile(new File(['clip'], 'replacement.mp4', { type: 'video/mp4' }))
    fireEvent.click(screen.getByRole('button', { name: '移除视频' }))
    await act(async () => finishUpload({ assetId: 'replacement' }))

    expect(onChange).toHaveBeenCalledExactlyOnceWith({ kind: 'video' })
  })
})
