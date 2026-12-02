import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, test } from 'vitest'
import { getI18n, initI18n } from './index.js'
import { en } from './locales/en.js'
import { zhCN } from './locales/zh-CN.js'
import type { DramaSummary } from '../dramas/api.js'
import { StageGlobalView } from '../views/StageGlobalView.js'
import { DramaStageView } from '../views/DramaStageView.js'
import { MaterialPanel } from '../stage/components/MaterialPanel.js'
import { SceneTreePanel } from '../stage/components/SceneTreePanel.js'
import { DreamLoomModelPicker } from '../stage/components/ModelPicker.js'
import { UiError } from './ui-error.js'
import type { ComponentProps } from 'react'
import type { CameraStudioApi, MaterialSlot } from '@dreamerbird/camera-studio'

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

const dramas: DramaSummary[] = [
  { id: 'drama_1', name: 'Demo Drama', updatedAt: 0 } as unknown as DramaSummary,
]

/** 按 URL 分流 scenes3d / stage-library 两类请求的空数据桩。 */
function stageFetchStub(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('stage-library')) {
      return new Response(JSON.stringify({ entries: [] }), { status: 200 })
    }
    return new Response(JSON.stringify({ scenes: [] }), { status: 200 })
  }) as typeof fetch
}

const noopApi = {} as CameraStudioApi

const materialSlot = (over: Partial<MaterialSlot> = {}): MaterialSlot =>
  ({
    slotId: 'slot_1',
    slotKey: 'slots.main',
    materialName: 'Steel',
    meshName: 'BodyMesh',
    values: { color: '#888888', metalness: 0.5, roughness: 0.5, emissive: '#000000', opacity: 1 },
    ...over,
  }) as MaterialSlot

function modelPickerProps(
  overrides: Partial<ComponentProps<typeof DreamLoomModelPicker>> = {},
): ComponentProps<typeof DreamLoomModelPicker> {
  return {
    entries: [],
    getThumbUrl: () => undefined,
    onPlace: () => {},
    onDragStart: () => {},
    onImport: async () => ({}) as never,
    onClose: () => {},
    ...overrides,
  }
}

describe('batch B5b stage i18n', () => {
  beforeEach(async () => {
    localStorage.clear()
    localStorage.setItem('dreamloom-language', 'zh-CN')
    location.hash = '#/dramas/dreamloom'
    await initI18n()
  })

  test('en:StageGlobalView 库标题/副标题/空态/对话框渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(<StageGlobalView dramas={dramas} fetchFn={stageFetchStub()} />)
    expect(await screen.findByText('Global Studio Scene Library')).toBeInTheDocument()
    expect(
      screen.getByText('Reuse published scene and model snapshots across projects.'),
    ).toBeInTheDocument()
    expect(await screen.findByText('No global scenes yet')).toBeInTheDocument()
    expect(
      screen.getByText('Publish your first reusable scene from a project scene list.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Scenes' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Models' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    expect(await screen.findByLabelText('Project for models')).toBeInTheDocument()
    expect(await screen.findByText('No global models yet')).toBeInTheDocument()
    expect(screen.getByText('The current project has no models yet')).toBeInTheDocument()
    expect(
      screen.getByText('Import a model in the scene editor, then publish it here.'),
    ).toBeInTheDocument()
  })

  test('zh-CN:StageGlobalView 回验原中文', async () => {
    await getI18n().changeLanguage('zh-CN')
    render(<StageGlobalView dramas={dramas} fetchFn={stageFetchStub()} />)
    expect(await screen.findByText('全局摄影棚场景库')).toBeInTheDocument()
    expect(screen.getByText('在项目之间复用已发布的场景与模型快照。')).toBeInTheDocument()
    expect(await screen.findByText('还没有全局场景')).toBeInTheDocument()
  })

  test('en:DramaStageView 标题/空态渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(<DramaStageView dramaId="drama_1" fetchFn={stageFetchStub()} />)
    expect(await screen.findByText('Virtual Studio')).toBeInTheDocument()
    expect(
      screen.getByText('Manage project scenes, or publish reusable scenes to the global library.'),
    ).toBeInTheDocument()
    expect(await screen.findByText('No studio scenes yet')).toBeInTheDocument()
    expect(
      screen.getByText('Create a scene and start building your 3D space.'),
    ).toBeInTheDocument()
  })

  test('en:MaterialPanel 标量与贴图字段标签渲染英文(mesh/material 术语)', async () => {
    await getI18n().changeLanguage('en')
    const api = {
      ...noopApi,
      materials: {
        list: async () => [materialSlot()],
      },
    } as unknown as CameraStudioApi
    render(
      <MaterialPanel api={api} objectId="object_1" storage={{} as never} version={0} />,
    )
    expect(await screen.findByText('Color')).toBeInTheDocument()
    expect(screen.getByText('Metalness')).toBeInTheDocument()
    expect(screen.getByText('Roughness')).toBeInTheDocument()
    expect(screen.getByText('Emissive')).toBeInTheDocument()
    expect(screen.getByText('Opacity')).toBeInTheDocument()
    expect(screen.getByText('Base color map')).toBeInTheDocument()
    expect(screen.getByText('Normal map')).toBeInTheDocument()
    expect(screen.getByText('Roughness map')).toBeInTheDocument()
    expect(screen.getByText('Metalness map')).toBeInTheDocument()
    expect(screen.getByText('Emissive map')).toBeInTheDocument()
  })

  test('en:SceneTreePanel 场景树标题/计数/空态渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(<SceneTreePanel api={noopApi} objects={[]} selectedObjectIds={[]} />)
    expect(screen.getByText('Scene')).toBeInTheDocument()
    expect(screen.getByText('0 objects')).toBeInTheDocument()
    expect(screen.getByText('Add models or primitives from the toolbar')).toBeInTheDocument()
  })

  test('en:ModelPicker 导入失败路径 — 无 job.error 的 UiError 显示英文翻译而非裸 key', async () => {
    await getI18n().changeLanguage('en')
    const onImportFiles = async (): Promise<void> => {
      throw new UiError('stage.editor.modelImportIncomplete')
    }
    render(<DreamLoomModelPicker {...modelPickerProps({ onImportFiles })} />)
    fireEvent.change(screen.getByTestId('native-model-file-input'), {
      target: { files: [new File(['glb'], 'chair.glb')] },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Import model' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Model import did not finish'),
    )
  })

  test('ModelPicker 导入失败路径 — job.error 协议对象(非 Error 实例)逐字透传服务端原文', async () => {
    await getI18n().changeLanguage('en')
    const onImportFiles = async (): Promise<void> => {
      // AgentErrorDto 形态的 JSON 协议对象,与 camera-studio jobs.get 返回值一致
      throw { code: 'invalid-model', message: '顶点数超出上限' }
    }
    render(<DreamLoomModelPicker {...modelPickerProps({ onImportFiles })} />)
    fireEvent.change(screen.getByTestId('native-model-file-input'), {
      target: { files: [new File(['glb'], 'chair.glb')] },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Import model' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('顶点数超出上限'),
    )
  })

  test('en 语言包模板插值变量集合与 zh 完全一致(stage)', () => {
    assertSameInterpolationVars(zhCN.stage, en.stage, 'stage')
  })
})
