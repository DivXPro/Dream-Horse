import type { DramaResourceRefPart } from '@dreamloom/script-core'

export const AGENT_PROMPT_EVENT = 'dreamloom:agent-prompt'
export const AGENT_OPEN_EVENT = 'dreamloom:agent-open'

export type AgentNodeReference = {
  type: 'production-node'
  nodeType: 'set' | 'character' | 'prop' | 'image' | 'text' | 'roll' | 'shoot'
  label?: string | undefined
  entityId?: string | undefined
  episodeId: string
  sceneId: string
  rollId: string
}

export type AgentPromptRequest = {
  text: string
  files?: File[] | undefined
  /**
   * Migration bridge: character/prop/set/roll nodes also become visible,
   * persistent `data-resource-ref` user context parts. Image/text/shoot stay
   * legacy hidden metadata; this array remains for the existing read path.
   */
  references?: AgentNodeReference[] | undefined
  /**
   * Already-shaped user context refs for non-production-node entry points,
   * such as the scene-scoped auto-storyboard action. They become visible,
   * persistent tags and are validated again before sending.
   */
  resourceParts?: DramaResourceRefPart[] | undefined
  /** Text rendered after inline resource context tags. */
  textAfterResources?: string | undefined
  /**
   * Structured context the transcript does not render. Each entry becomes a
   * `data-<key>` part of the user message, so it travels to the server (and
   * into the saved transcript) without being shown as text.
   */
  data?: Record<string, unknown> | undefined
}

/** 字符串参数保留给已有的一键提示词;节点对话用文字 + 隐性结构化引用。 */
export function requestAgentPrompt(prompt: string | AgentPromptRequest) {
  window.dispatchEvent(new CustomEvent(AGENT_PROMPT_EVENT, { detail: prompt }))
}

export function openAgentPanel(draftReference?: DramaResourceRefPart | File) {
  window.dispatchEvent(new CustomEvent(AGENT_OPEN_EVENT, { detail: draftReference }))
}
