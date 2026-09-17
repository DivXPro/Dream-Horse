/**
 * 前端单一配置源(双形态兼容收口):API 基址与工作区 id 只许从这里取,
 * 不许在业务代码里再写字面量。单机形态用默认值;SaaS 形态经
 * VITE_API_BASE / VITE_WORKSPACE_ID 覆盖(工作区后续由登录态接管时,
 * 也只改这一个模块)。
 */
export const appConfig = {
  apiBase: (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api',
  workspaceId: (import.meta.env.VITE_WORKSPACE_ID as string | undefined) ?? 'workspace_dreamloom',
} as const
