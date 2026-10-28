export const AGENT_PROMPT_EVENT = 'dreamloom:agent-prompt'

export function requestAgentPrompt(prompt: string) {
  window.dispatchEvent(new CustomEvent(AGENT_PROMPT_EVENT, { detail: prompt }))
}
