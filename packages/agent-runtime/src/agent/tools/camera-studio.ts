import { CameraAgentError, cameraAgentInputs, parseCameraAgentCommand, parseCameraAgentResult } from '@dreamloom/script-core'
import type { CameraAgentCommand, CameraAgentExecutor } from '@dreamloom/script-core'
import { tool } from 'ai'
import type { Tool } from 'ai'
import type { ZodType } from 'zod'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import type { AgentToolMetadata } from './metadata.js'

const DESCRIPTIONS = {
  inspect: {
    'zh-CN': '查看已打开的摄影棚场景，返回场景 ID、名称、当前机位和所有机位。省略 sceneId 时查看当前剧目打开的摄影棚场景。',
    en: 'Inspect the open Camera Studio scene and list its scene ID, name, active camera, and cameras. Omit sceneId to inspect the open scene for the current drama.',
  },
  createCamera: {
    'zh-CN': '在已打开的摄影棚场景中新增机位。sceneId 使用 inspect_camera_studio 返回的 3D 场景 ID。可选传入完整的机位位置和旋转，旋转使用 XYZ 欧拉角（弧度）。',
    en: 'Add a camera to the open Camera Studio scene. Use the 3D scene ID from inspect_camera_studio. Optionally supply a complete position and rotation using XYZ Euler angles in radians.',
  },
  updateCamera: {
    'zh-CN': '更新摄影棚机位的位置或旋转（XYZ 欧拉角，弧度）。用 inspect_camera_studio 确认 sceneId、objectId 和当前 revision，传 expectedRevision 可在场景版本变更时拒绝更新。',
    en: 'Update a Camera Studio camera position or rotation (XYZ Euler angles in radians). Use inspect_camera_studio to identify the sceneId, objectId, and current revision. Pass expectedRevision to guard against intervening changes.',
  },
  activateCamera: {
    'zh-CN': '切换已打开的摄影棚场景的当前机位。sceneId 和 objectId 使用 inspect_camera_studio 返回的 ID。',
    en: 'Set the active camera in the open Camera Studio scene. Use the sceneId and objectId returned by inspect_camera_studio.',
  },
  exportStill: {
    'zh-CN': '从已打开的摄影棚场景导出静帧，由用户在桌面保存对话框中选择保存位置。sceneId 必填。省略 cameraId 时使用当前机位。',
    en: 'Export a still from the open Camera Studio scene. The user chooses where to save it in the desktop save dialog. Provide sceneId. Omit cameraId to use the active camera.',
  },
  exportVideo: {
    'zh-CN': '从已打开的摄影棚场景导出视频，由用户在桌面保存对话框中选择保存位置。sceneId 必填。省略 cameraId 时使用当前机位。',
    en: 'Export a video from the open Camera Studio scene. The user chooses where to save it in the desktop save dialog. Provide sceneId. Omit cameraId to use the active camera.',
  },
} satisfies Record<CameraAgentCommand['type'], LocalizedText>

const ERRORS = {
  SCENE_NOT_OPEN: {
    'zh-CN': '请先在摄影棚中打开当前剧目的 3D 场景。',
    en: 'Open a 3D scene for the current drama in Camera Studio first.',
  },
  SCENE_MISMATCH: {
    'zh-CN': '目标 3D 场景与当前剧目打开的摄影棚场景不一致。请重新查看当前场景。',
    en: 'The requested 3D scene differs from the open Camera Studio scene for this drama. Inspect the open scene again.',
  },
  EDITOR_UNAVAILABLE: {
    'zh-CN': '摄影棚暂时无法响应。请等当前场景加载完成。',
    en: 'Camera Studio is unavailable. Wait for the current scene to load.',
  },
  COMMAND_FAILED: {
    'zh-CN': '摄影棚操作失败。',
    en: 'The Camera Studio operation failed.',
  },
  REVISION_CONFLICT: {
    'zh-CN': '摄影棚场景已更新。请重新查看场景和机位，再决定是否继续修改。',
    en: 'The Camera Studio scene has changed. Inspect the scene and cameras again before editing.',
  },
  ABORTED: {
    'zh-CN': '摄影棚操作已中断。',
    en: 'The Camera Studio operation was interrupted.',
  },
} satisfies Record<CameraAgentError['code'], LocalizedText>

const STUDIO_DIRECTIVE = {
  'zh-CN': '对于已打开的桌面摄影棚场景，先调用 inspect_camera_studio 获取当前 3D 场景和机位 ID。修改或导出时必须明确使用查询到的 sceneId。只有用户要求导出时才调用导出工具，按返回的 saved 或 canceled 如实报告结果。',
  en: 'For an open desktop Camera Studio scene, call inspect_camera_studio first to obtain the current 3D scene and camera IDs. Use the observed sceneId for changes and exports. Call an export tool only when the user asks to export, and report the returned saved or canceled status.',
} satisfies LocalizedText

export function cameraStudioDirective(locale: AgentLocale): string {
  return pick(STUDIO_DIRECTIVE, locale)
}

export function cameraStudioTools(execute: CameraAgentExecutor, locale: AgentLocale): Record<string, Tool> {
  function cameraTool<Input extends object>(type: CameraAgentCommand['type'], inputSchema: ZodType<Input>) {
    const metadata: AgentToolMetadata = { impact: type === 'inspect' ? 'read' : 'write', resource: 'camera-studio' }
    return tool({
      description: pick(DESCRIPTIONS[type], locale),
      inputSchema,
      metadata,
      async execute(input, { abortSignal }) {
        const command = parseCameraAgentCommand({ ...input, type })
        try {
          if (abortSignal?.aborted) throw new CameraAgentError('ABORTED')
          const result = parseCameraAgentResult(await execute(command, abortSignal))
          if (result.type !== command.type || (command.sceneId !== undefined && result.sceneId !== command.sceneId)) {
            throw new CameraAgentError('COMMAND_FAILED')
          }
          return result
        } catch (error) {
          const code = error instanceof CameraAgentError ? error.code : 'COMMAND_FAILED'
          return { error: { code, message: pick(ERRORS[code], locale) } }
        }
      },
    })
  }

  return {
    inspect_camera_studio: cameraTool('inspect', cameraAgentInputs.inspect),
    add_camera_studio_camera: cameraTool('createCamera', cameraAgentInputs.createCamera),
    update_camera_studio_camera: cameraTool('updateCamera', cameraAgentInputs.updateCamera),
    activate_camera_studio_camera: cameraTool('activateCamera', cameraAgentInputs.activateCamera),
    export_camera_studio_still: cameraTool('exportStill', cameraAgentInputs.exportStill),
    export_camera_studio_video: cameraTool('exportVideo', cameraAgentInputs.exportVideo),
  }
}
