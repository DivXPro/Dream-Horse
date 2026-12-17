import { CameraAgentError, type CameraAgentErrorCode } from '@dreamloom/script-core/camera-agent'

const hostCodes: Record<string, CameraAgentErrorCode> = {
  INVALID_STATE: 'CONTEXT_CHANGED',
  INVALID_ARGUMENT: 'INVALID_STAGE_EDIT',
  INVALID_ID_KIND: 'INVALID_STAGE_EDIT',
  ASSET_NOT_FOUND: 'INVALID_STAGE_EDIT',
  KEYFRAME_NOT_FOUND: 'INVALID_STAGE_EDIT',
  OBJECT_NOT_FOUND: 'STAGE_OBJECT_UNAVAILABLE',
  REVISION_CONFLICT: 'REVISION_CONFLICT',
  API_NOT_READY: 'EDITOR_UNAVAILABLE',
  API_DISPOSED: 'EDITOR_UNAVAILABLE',
  SCENE_UNAVAILABLE: 'EDITOR_UNAVAILABLE',
}

// The SDK also attaches scene data, raw exceptions and partial receipts to details.
// Only forward actionable Pipe fields. Never serialize the entire error.
export function pipeError(error: unknown) {
  if (error instanceof CameraAgentError || !error || typeof error !== 'object') return error
  const { code, message: rawMessage, details } = error as Record<string, unknown>
  if (typeof code !== 'string' || !/^[A-Z_]{2,48}$/.test(code)) return error
  const { line, column, completed, command, cause } = (details ?? {}) as Record<string, unknown>
  const reason = (cause as { reason?: unknown } | null)?.reason
  const message = code === 'RESOURCE_LOAD_FAILED' && rawMessage === 'Could not evaluate the solid'
    ? (typeof reason === 'string' && /^Error: (Modeling timed out|Modeling worker failed|Cannot load modeling kernel|Invalid modeling reply|Unsupported modeling protocol)$/.test(reason)
        ? reason.slice(7) : rawMessage)
    : rawMessage
  const safeMessage = typeof message === 'string' && (
    (code === 'RESOURCE_LOAD_FAILED' && rawMessage === 'Could not evaluate the solid') ||
    (code === 'FORBIDDEN' && message === 'Modeling is read-only') ||
    (code === 'CAPABILITY_UNAVAILABLE' && ['READ_ONLY', 'SCENE_UNAVAILABLE', 'MODELING_DISABLED'].includes(message)) ||
    (code === 'INVALID_ARGUMENT' && /^(Pipe \d+:\d+ |Invalid modeling input \(|Invalid modeling geometry$)/.test(message)) ||
    (code === 'REVISION_CONFLICT' && /^revision 冲突: expected \d+, actual \d+$/.test(message)) ||
    (code === 'PAYLOAD_TOO_LARGE' && message.startsWith('Pipe '))
  )
  return new CameraAgentError(hostCodes[code] ?? 'COMMAND_FAILED', {
    code, line, column, completed,
    ...(typeof command === 'string' && /^[a-zA-Z_]\w{0,63}$/.test(command) && { command }),
    ...(safeMessage && { message: message.split(/[\r\n]/)[0]!.slice(0, 320) }),
  })
}
