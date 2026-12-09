export const defaultAgentPluginCatalogUrl =
  'https://github.com/DivXPro/dreamhorse-skills/releases/latest/download/skills-index.json'

export const agentPluginChannels = {
  list: 'agent-plugins:list',
  install: 'agent-plugins:install',
  remove: 'agent-plugins:remove',
} as const

export type AgentPluginSkillRef = {
  id: string
  group: 'system' | 'creative'
  version: string
}

export type AgentPluginText = {
  name?: string
  description?: string
}

export type AgentPluginLocalizations = Partial<Record<'en' | 'zh-CN', AgentPluginText>>

export type AgentPluginView = {
  id: string
  kind: 'skills-only' | 'skills+runtime'
  version: string
  description: string
  localizations?: AgentPluginLocalizations
  skills: AgentPluginSkillRef[]
  permissions?: string[]
  installedVersion?: string
  updateAvailable?: boolean
}

export type AgentPluginCatalogView = {
  releaseTag?: string
  catalogUnavailable?: boolean
  plugins: AgentPluginView[]
}

export type AgentPlugins = {
  list(options?: { cacheOnly: boolean }): Promise<AgentPluginCatalogView>
  install(id: string, version?: string): Promise<void>
  remove(id: string): Promise<boolean>
}
