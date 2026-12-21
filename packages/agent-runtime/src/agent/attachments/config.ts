import type { AgentAttachmentLimits } from './types.js'

export const DEFAULT_AGENT_ATTACHMENT_LIMITS: AgentAttachmentLimits = {
  maxBytes: 100 * 1024 * 1024,
  maxPerMessage: 10,
  maxSessionBytes: 200 * 1024 * 1024,
  textInlineMaxBytes: 64 * 1024,
}

/** Integer > 0 only; anything else (missing, garbage, Infinity, 0) → fallback. */
function positiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) return fallback
  return parsed
}

/**
 * Attachment limits from the environment, falling back per-key to
 * `DEFAULT_AGENT_ATTACHMENT_LIMITS` on missing or invalid values:
 *
 *   AGENT_ATTACHMENT_MAX_BYTES            (default 100 MiB)
 *   AGENT_ATTACHMENT_MAX_PER_MESSAGE      (default 10)
 *   AGENT_ATTACHMENT_MAX_SESSION_BYTES    (default 200 MiB)
 *   AGENT_ATTACHMENT_TEXT_INLINE_MAX_BYTES (default 64 KiB)
 */
export function agentAttachmentLimitsFromEnv(
  env: Record<string, string | undefined>,
): AgentAttachmentLimits {
  return {
    maxBytes: positiveInt(env['AGENT_ATTACHMENT_MAX_BYTES'], DEFAULT_AGENT_ATTACHMENT_LIMITS.maxBytes),
    maxPerMessage: positiveInt(env['AGENT_ATTACHMENT_MAX_PER_MESSAGE'], DEFAULT_AGENT_ATTACHMENT_LIMITS.maxPerMessage),
    maxSessionBytes: positiveInt(env['AGENT_ATTACHMENT_MAX_SESSION_BYTES'], DEFAULT_AGENT_ATTACHMENT_LIMITS.maxSessionBytes),
    textInlineMaxBytes: positiveInt(env['AGENT_ATTACHMENT_TEXT_INLINE_MAX_BYTES'], DEFAULT_AGENT_ATTACHMENT_LIMITS.textInlineMaxBytes),
  }
}
