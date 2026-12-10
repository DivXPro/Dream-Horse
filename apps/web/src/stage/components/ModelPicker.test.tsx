import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@dreamerbird/camera-studio'
import type { ComponentProps } from 'react'
import type { ModelEntry } from '@dreamerbird/camera-studio'
import { describe, expect, test, vi } from 'vitest'
import { getI18n } from '@/i18n'
import { DreamLoomModelPicker } from './ModelPicker.js'
import { builtinMannequins } from '../builtinMannequins.js'

const entry: ModelEntry = {
  id: 'model_chair',
  kind: 'model',
  name: '椅子',
  rig: 'static',
  blobId: 'blob_chair',
  contentHash: 'hash_chair',
  boneCount: 0,
  vertexCount: 128,
  createdAt: 1,
}

const catalogChair: ModelEntry = {
  ...entry,
  id: 'seed-model-chair',
  name: 'MangaKa Props - M_Fu_R_Chair_21',
  blobId: 'catalog:models/MangaKa Props - M_Fu_R_Chair_21.glb',
}

function renderPicker(overrides: Partial<ComponentProps<typeof DreamLoomModelPicker>> = {}) {
  const props: ComponentProps<typeof DreamLoomModelPicker> = {
    entries: [entry],
    getThumbUrl: () => undefined,
    onPlace: vi.fn(),
    onDragStart: vi.fn(),
    onImport: vi.fn().mockResolvedValue(entry),
    onClose: vi.fn(),
    ...overrides,
  }
  render(<DreamLoomModelPicker {...props} />)
  return props
}

describe('DreamLoomModelPicker', () => {
  test('shows both built-in mannequins in the character folder', () => {
    const oldBots = ['X Bot', 'Y Bot'].map((name) => ({
      ...entry, id: `seed-model-${name}`, name, blobId: `catalog:models/${name}.glb`,
    }))
    const props = renderPicker({ entries: [...builtinMannequins, ...oldBots] })

    fireEvent.click(screen.getByRole('button', { name: /人物.*2/ }))
    fireEvent.click(screen.getByRole('button', { name: '放置 Manny' }))
    expect(props.onPlace).toHaveBeenCalledWith(builtinMannequins[0])
    expect(screen.getByRole('button', { name: '放置 Quinn' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '放置 X Bot' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '放置 Y Bot' })).not.toBeInTheDocument()
  })

  test('uses DreamHorse dialog and cards to place a model', () => {
    const props = renderPicker()

    expect(screen.getByRole('dialog')).toHaveAttribute('data-slot', 'dialog-content')
    fireEvent.click(screen.getByRole('button', { name: '导入模型 1 个模型' }))
    expect(screen.getByTestId(`native-model-entry-${entry.id}`)).toHaveAttribute('data-slot', 'card')
    fireEvent.click(screen.getByRole('button', { name: '放置 椅子' }))
    expect(props.onPlace).toHaveBeenCalledWith(entry)
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  test('finds the catalog folder and its models by localized short name', async () => {
    const props = renderPicker({ entries: [catalogChair, { ...entry, name: catalogChair.name }] })

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索目录或模型' }), { target: { value: '椅子' } })
    fireEvent.click(screen.getByRole('button', { name: /家具.*道具/ }))
    const card = screen.getByTestId(`native-model-entry-${catalogChair.id}`)
    expect(card).toHaveTextContent('椅子 21')
    expect(screen.queryByTestId(`native-model-entry-${entry.id}`)).not.toBeInTheDocument()

    try {
      await act(async () => { await getI18n().changeLanguage('en') })
      fireEvent.change(screen.getByRole('searchbox', { name: 'Search this folder' }), { target: { value: 'chair' } })
      fireEvent.click(screen.getByRole('button', { name: 'Place Chair 21' }))
      expect(props.onPlace).toHaveBeenCalledWith(catalogChair)
      fireEvent.click(screen.getByRole('button', { name: 'Back to folders' }))
      fireEvent.change(screen.getByRole('searchbox', { name: 'Search folders or models' }), { target: { value: '' } })
      fireEvent.click(screen.getByRole('button', { name: /Imported models/ }))
      expect(screen.getByRole('button', { name: `Place ${catalogChair.name}` })).toBeVisible()
    } finally {
      await act(async () => { await getI18n().changeLanguage('zh-CN') })
    }
  })

  test('finds catalog filenames when underscores are typed as spaces', () => {
    renderPicker({ entries: [catalogChair] })
    const search = { target: { value: 'M Fu R Chair 21' } }

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索目录或模型' }), search)
    fireEvent.click(screen.getByRole('button', { name: /家具.*道具/ }))
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索当前目录' }), search)

    expect(screen.getByRole('button', { name: '放置 椅子 21' })).toBeVisible()
  })

  test('finds and places a catalog model by its Japanese short name', async () => {
    const props = renderPicker({ entries: [catalogChair] })

    try {
      await act(async () => { await getI18n().changeLanguage('ja') })
      fireEvent.change(screen.getByRole('searchbox', { name: 'フォルダーまたはモデルを検索' }), {
        target: { value: '椅子' },
      })
      fireEvent.click(screen.getByRole('button', { name: /家具・小物/ }))
      fireEvent.change(screen.getByRole('searchbox', { name: 'このフォルダー内を検索' }), {
        target: { value: '椅子' },
      })
      fireEvent.click(screen.getByRole('button', { name: '椅子 21を配置' }))
      expect(props.onPlace).toHaveBeenCalledWith(catalogChair)
    } finally {
      await act(async () => { await getI18n().changeLanguage('zh-CN') })
    }
  })

  test('lets users browse the imported models folder before the first import', () => {
    renderPicker({ entries: [catalogChair] })

    fireEvent.click(screen.getByRole('button', { name: '导入模型 0 个模型' }))

    expect(screen.getByRole('heading', { name: '导入模型' })).toBeVisible()
    expect(screen.getByRole('status')).toHaveTextContent('没有找到匹配的条目')
  })

  test('imports the selected model through the library callback', async () => {
    const props = renderPicker()
    const file = new File(['fbx'], 'chair.fbx')

    const input = screen.getByTestId('native-model-file-input')
    expect(input.getAttribute('accept')?.split(',')).toContain('.fbx')
    fireEvent.change(input, {
      target: { files: [file] },
    })
    fireEvent.click(screen.getByRole('button', { name: '导入模型' }))

    await waitFor(() => expect(props.onImport).toHaveBeenCalledWith(file))
    expect(await screen.findByRole('button', { name: '放置 椅子' })).toBeVisible()
    expect(props.onClose).not.toHaveBeenCalled()
  })

  test('imports multiple GLTF resources through the batch callback', async () => {
    const onImportFiles = vi.fn().mockResolvedValue(undefined)
    const props = renderPicker({ onImportFiles })
    const files = [
      new File(['gltf'], 'chair.gltf'),
      new File(['bin'], 'chair.bin'),
      new File(['png'], 'chair.png'),
    ]

    fireEvent.change(screen.getByTestId('native-model-file-input'), {
      target: { files },
    })
    fireEvent.click(screen.getByRole('button', { name: '导入模型' }))

    await waitFor(() => expect(onImportFiles).toHaveBeenCalledWith(files))
    expect(props.onImport).not.toHaveBeenCalled()
  })

  test('keeps the non-modal picker open during drag and closes on drag end', () => {
    const props = renderPicker()

    fireEvent.click(screen.getByRole('button', { name: '导入模型 1 个模型' }))
    fireEvent.dragStart(screen.getByTestId(`native-model-entry-${entry.id}`))

    expect(props.onDragStart).toHaveBeenCalledWith(entry)
    expect(props.onClose).not.toHaveBeenCalled()
    expect(document.querySelector('[data-slot="dialog-overlay"]')).toHaveClass('pointer-events-none')
    fireEvent.dragEnd(screen.getByTestId(`native-model-entry-${entry.id}`))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })
})
