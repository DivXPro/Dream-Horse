export const AGENT_PROMPT_EVENT = 'dreamloom:agent-prompt'

export type AgentNodeReference = {
  type: 'production-node'
  nodeType: 'location' | 'character' | 'prop' | 'image' | 'text' | 'roll' | 'shoot'
  label?: string | undefined
  entityId?: string | undefined
  episodeId: string
  sceneId: string
  rollId: string
}

export type AgentPromptRequest = {
  text: string
  /**
   * Migration bridge: character/prop/location/roll nodes also become visible,
   * persistent `data-resource-ref` user context parts. Image/text/shoot stay
   * legacy hidden metadata; this array remains for the existing read path.
   */
  references?: AgentNodeReference[] | undefined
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
