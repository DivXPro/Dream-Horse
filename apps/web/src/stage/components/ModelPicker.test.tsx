import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import type { ModelEntry } from '@dreamerbird/camera-studio'
import { describe, expect, test, vi } from 'vitest'
import { DreamLoomModelPicker } from './ModelPicker.js'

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
  test('uses DreamHorse dialog and cards to place a model', () => {
    const props = renderPicker()

    expect(screen.getByRole('dialog')).toHaveAttribute('data-slot', 'dialog-content')
    expect(screen.getByTestId(`native-model-entry-${entry.id}`)).toHaveAttribute('data-slot', 'card')
    fireEvent.click(screen.getByRole('button', { name: '放置 椅子' }))
    expect(props.onPlace).toHaveBeenCalledWith(entry)
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  test('imports the selected model through the library callback', async () => {
    const props = renderPicker()
    const file = new File(['glb'], 'chair.glb', { type: 'model/gltf-binary' })

    fireEvent.change(screen.getByTestId('native-model-file-input'), {
      target: { files: [file] },
    })
    fireEvent.click(screen.getByRole('button', { name: '导入模型' }))

    await waitFor(() => expect(props.onImport).toHaveBeenCalledWith(file))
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

    fireEvent.dragStart(screen.getByTestId(`native-model-entry-${entry.id}`))

    expect(props.onDragStart).toHaveBeenCalledWith(entry)
    expect(props.onClose).not.toHaveBeenCalled()
    expect(document.querySelector('[data-slot="dialog-overlay"]')).toHaveClass('pointer-events-none')
    fireEvent.dragEnd(screen.getByTestId(`native-model-entry-${entry.id}`))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })
})
