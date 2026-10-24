/** 前端单一配置源: API 基址由环境变量覆盖，工作区由 URL 中的明确 ID 指定。 */
export const appConfig = {
  apiBase: (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api',
} as const
