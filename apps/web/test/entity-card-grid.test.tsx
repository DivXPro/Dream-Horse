import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { EntityCardItem } from '../src/components/EntityCardGrid.js'
import { EntityCardGrid } from '../src/components/EntityCardGrid.js'
import type { RefImageState } from '../src/imagegen/useImageGenJobs.js'

afterEach(cleanup)

const IDLE: RefImageState = {
  activeJob: null,
  assetId: null,
  succeededJobId: null,
  failedJob: null,
}
const RUNNING: RefImageState = {
  ...IDLE,
  activeJob: {
    id: 'imgjob_1',
    dramaId: 'w',
    provider: 'p',
    model: null,
    status: 'running',
    request: {
      prompt: 'p',
      mode: 'text_to_image',
      size: { width: 1024, height: 1024 },
      targetAssetType: 'character_avatar',
      referenceAssetIds: [],
      n: 1,
      options: {},
      refId: 'character_1',
    },
    assetIds: null,
    error: null,
    createdAt: 1,
    updatedAt: 1,
  },
}

const FAILED: RefImageState = {
  ...IDLE,
  failedJob: {
    id: 'imgjob_failed_1',
    dramaId: 'w',
    provider: 'p',
    model: null,
    status: 'failed',
    request: {
      prompt: 'p',
      mode: 'text_to_image',
      size: { width: 1024, height: 1024 },
      targetAssetType: 'character_avatar',
      referenceAssetIds: [],
      n: 1,
      options: {},
      refId: 'character_1',
    },
    assetIds: null,
    error: { code: 'GENERATION_FAILED', message: '模型暂时不可用' },
    createdAt: 2,
    updatedAt: 2,
  },
}

function makeItem(overrides: Partial<EntityCardItem> = {}): EntityCardItem {
  return {
    id: 'character_1',
    name: '老周',
    stats: [],
    placeholderColor: '#888',
    gen: { state: IDLE, onGenerate: () => {} },
    ...overrides,
  }
}

function fileInputFor(id: string) {
  return document.querySelector(`[data-testid="avatar-input-${id}"]`) as HTMLInputElement
}

const png = new File(['x'], 'a.png', { type: 'image/png' })

describe('EntityCardGrid 生图/上传互斥', () => {
  test('角色卡片直接生成，图片操作收进菜单，定妆照也使用生成文案', async () => {
    const onGenerate = vi.fn()
    const onGenerateLook = vi.fn()
    render(
      <EntityCardGrid
        items={[makeItem({
          imageUrl: '/avatar.png',
          gen: { state: IDLE, onGenerate },
          look: { threeViewImageUrl: '/look.png', gen: { state: IDLE, onGenerate: onGenerateLook } },
        })]}
        onEdit={() => {}}
        onUpload={() => {}}
        onUploadLook={() => {}}
        onDeleteImage={() => {}}
        onDeleteLook={() => {}}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '生成' }))
    expect(onGenerate).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('regen-image-character_1')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '上传老周形象' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '操作' }))
    expect(await screen.findByRole('menuitem', { name: '上传老周形象' })).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    fireEvent.click(screen.getByRole('tab', { name: '服化道' }))
    fireEvent.click(screen.getByRole('button', { name: '生成' }))
    expect(onGenerateLook).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('delete-three-view-character_1')).not.toBeInTheDocument()
  })

  test('角色图片删除需要确认', async () => {
    const onDeleteImage = vi.fn()
    render(
      <EntityCardGrid
        items={[makeItem({ imageUrl: '/avatar.png', look: {} })]}
        onEdit={() => {}}
        onUpload={() => {}}
        onUploadLook={() => {}}
        onDeleteImage={onDeleteImage}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除形象图' }))
    expect(onDeleteImage).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('alertdialog', { name: '删除图片？' })
    fireEvent.click(within(dialog).getByRole('button', { name: '删除' }))
    expect(onDeleteImage).toHaveBeenCalledOnce()
  })

  test('布景三种视图的图片和生图遮罩共用圆角容器', () => {
    const item = makeItem({
      id: 'set_1',
      name: '码头',
      imageUrl: '/scout.png',
      topView: { imageUrl: '/top.png' },
      multiView: { imageUrl: '/multi.png' },
      gen: { state: RUNNING, onGenerate: () => {} },
    })
    render(<EntityCardGrid items={[item]} onEdit={() => {}} onUpload={() => {}} />)

    for (const [label, image] of [
      ['堪景图', '/scout.png'],
      ['俯视图', '/top.png'],
      ['多视角', '/multi.png'],
    ]) {
      fireEvent.click(screen.getByRole('tab', { name: label }))
      const overlay = screen.getByTestId('media-busy')
      expect(overlay).toHaveAttribute('data-busy', 'true')
      expect(overlay).toHaveClass('dl-media-busy')
      expect(overlay).not.toHaveClass('rounded-[inherit]')
      expect(overlay.parentElement).toHaveClass('rounded-[inherit]')
      expect(overlay.parentElement?.querySelector('img')).toHaveAttribute('src', image)
    }
  })

  test('上传进行中:生图按钮禁用;上传完成后恢复;媒体区有呼吸遮罩', async () => {
    let resolveUpload!: () => void
    const onUpload = vi.fn(
      () =>
        new Promise<void>((res) => {
          resolveUpload = res
        }),
    )
    const item = makeItem()
    const { container } = render(<EntityCardGrid items={[item]} onEdit={() => {}} onUpload={onUpload} />)

    const gen = screen.getByTestId('gen-image-character_1') as HTMLButtonElement
    expect(gen.disabled).toBe(false)
    expect(container.querySelector('[data-testid="media-busy"]')?.getAttribute('data-busy')).toBe('false')

    fireEvent.change(fileInputFor('character_1'), { target: { files: [png] } })
    // 上传在途:生图禁用、上传按钮显示忙碌、媒体区呼吸遮罩出现
    await waitFor(() => expect(gen.disabled).toBe(true))
    expect(gen.title).toBe('上传中,暂不能生图')
    expect(onUpload).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-testid="media-busy"]')?.getAttribute('data-busy')).toBe('true')

    resolveUpload()
    await waitFor(() => expect(gen.disabled).toBe(false))
    expect(container.querySelector('[data-testid="media-busy"]')?.getAttribute('data-busy')).toBe('false')
  })

  test('上传失败也复位按钮,不再阻塞生图', async () => {
    let rejectUpload!: (err: Error) => void
    const onUpload = vi.fn(
      () =>
        new Promise<void>((_, rej) => {
          rejectUpload = rej
        }),
    )
    render(<EntityCardGrid items={[makeItem()]} onEdit={() => {}} onUpload={onUpload} />)
    const gen = screen.getByTestId('gen-image-character_1') as HTMLButtonElement

    fireEvent.change(fileInputFor('character_1'), { target: { files: [png] } })
    await waitFor(() => expect(gen.disabled).toBe(true))
    rejectUpload(new Error('boom'))
    await waitFor(() => expect(gen.disabled).toBe(false))
  })

  test('生图运行中:上传按钮禁用(带原因提示);媒体区有呼吸遮罩', () => {
    const onUpload = vi.fn()
    const { container } = render(<EntityCardGrid items={[makeItem({ gen: { state: RUNNING, onGenerate: () => {} } })]} onEdit={() => {}} onUpload={onUpload} />)

    const upload = screen.getByRole('button', { name: '上传老周形象' }) as HTMLButtonElement
    expect(upload.disabled).toBe(true)
    expect(upload.title).toBe('生成中,暂不能上传')
    expect(container.querySelector('[data-testid="media-busy"]')?.getAttribute('data-busy')).toBe('true')
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('生成中')
    expect(status).toHaveClass('sr-only')

    fireEvent.change(fileInputFor('character_1'), { target: { files: [png] } })
    expect(onUpload).not.toHaveBeenCalled()
  })

  test.each([
    ['角色', 'character_1', 'gradient'],
    ['道具', 'prop_1', 'icon'],
  ] as const)('%s主图生图时保留悬浮重抽，结束后可点击', (_kind, id, placeholderVariant) => {
    const onGenerate = vi.fn()
    const item = makeItem({
      id,
      placeholderVariant,
      imageUrl: '/main.png',
      gen: { state: RUNNING, onGenerate },
    })
    const renderGrid = (card: EntityCardItem) => (
      <EntityCardGrid items={[card]} onEdit={() => {}} onUpload={() => {}} />
    )
    const { rerender } = render(renderGrid(item))
    const hoverReroll = screen.getByTestId(`regen-image-${id}`)
    expect(hoverReroll.closest('.group-hover\\:opacity-100')).toBeInTheDocument()
    expect(hoverReroll).toBeDisabled()
    fireEvent.click(hoverReroll)
    expect(onGenerate).not.toHaveBeenCalled()

    rerender(renderGrid({ ...item, gen: { state: IDLE, onGenerate } }))
    expect(hoverReroll).toBeEnabled()
    fireEvent.click(hoverReroll)
    expect(onGenerate).toHaveBeenCalledOnce()
  })

  test('服化道生图时菜单禁用删除并允许预览已有定妆照', async () => {
    const onDeleteLook = vi.fn()
    render(
      <EntityCardGrid
        items={[makeItem({
          look: {
            threeViewImageUrl: '/three-view.png',
            gen: { state: RUNNING, onGenerate: () => {} },
          },
        })]}
        onEdit={() => {}}
        onUpload={() => {}}
        onUploadLook={() => {}}
        onDeleteLook={onDeleteLook}
      />,
    )
    fireEvent.click(screen.getByRole('tab', { name: '服化道' }))
    fireEvent.click(screen.getByRole('button', { name: '操作' }))
    const deleteImage = await screen.findByRole('menuitem', { name: '删除老周定妆照' })
    expect(deleteImage).toHaveAttribute('aria-disabled', 'true')
    expect(onDeleteLook).not.toHaveBeenCalled()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    const preview = screen.getByRole('button', { name: '预览图片' })
    expect(preview).toBeEnabled()
    fireEvent.click(preview)
    expect(screen.getByRole('dialog', { name: '老周定妆照预览' })).toBeInTheDocument()
  })

  test('服化道链运行同样阻塞形象 tab 的上传(卡级互斥)', async () => {
    render(
      <EntityCardGrid
        items={[
          makeItem({
            look: {
              gen: { state: RUNNING, onGenerate: () => {} },
            },
          }),
        ]}
        onEdit={() => {}}
        onUpload={() => {}}
        onUploadLook={() => {}}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '操作' }))
    const upload = await screen.findByRole('menuitem', { name: '上传老周形象' })
    expect(upload).toHaveAttribute('aria-disabled', 'true')
    expect(upload.title).toBe('生成中,暂不能上传')
  })
})

describe('EntityCardGrid 生图按钮显隐', () => {
  test('未配置 gen 且未声明 hideGen:仍渲染禁用的「即将上线」占位(角色/布景行为不变)', () => {
    render(<EntityCardGrid items={[makeItem({ gen: undefined })]} onEdit={() => {}} onUpload={() => {}} />)
    const gen = screen.getByTestId('gen-image-character_1') as HTMLButtonElement
    expect(gen.disabled).toBe(true)
    expect(gen.title).toBe('AI 生图即将上线')
  })

  test('hideGen 为 true 时主图生图按钮整体不渲染', () => {
    render(<EntityCardGrid items={[makeItem({ gen: undefined, hideGen: true })]} onEdit={() => {}} onUpload={() => {}} />)
    expect(screen.queryByTestId('gen-image-character_1')).toBeNull()
  })
})

describe('EntityCardGrid 生图失败弹窗', () => {
  test('失败时弹出 AlertDialog 展示错误，卡片内不再渲染错误行，重试后关闭', async () => {
    const onRetry = vi.fn()
    render(
      <EntityCardGrid
        items={[makeItem({ gen: { state: FAILED, onGenerate: () => {}, onRetry } })]}
        onEdit={() => {}}
        onUpload={() => {}}
      />,
    )

    const card = screen.getByTestId('entity-card-character_1')
    expect(within(card).queryByRole('alert')).toBeNull()
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('生图失败')
    expect(dialog).toHaveTextContent('模型暂时不可用')

    fireEvent.click(within(dialog).getByRole('button', { name: '重试' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  test('关闭后同一失败任务不重复弹出，新失败任务会重新提示', async () => {
    const item = makeItem({ gen: { state: FAILED, onGenerate: () => {} } })
    const { rerender } = render(
      <EntityCardGrid items={[item]} onEdit={() => {}} onUpload={() => {}} />,
    )
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())

    rerender(<EntityCardGrid items={[item]} onEdit={() => {}} onUpload={() => {}} />)
    expect(screen.queryByRole('alertdialog')).toBeNull()

    const nextFailure = makeItem({
      gen: {
        state: {
          ...FAILED,
          failedJob: { ...FAILED.failedJob!, id: 'imgjob_failed_2' },
        },
        onGenerate: () => {},
      },
    })
    rerender(<EntityCardGrid items={[nextFailure]} onEdit={() => {}} onUpload={() => {}} />)
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('模型暂时不可用')
  })
})
