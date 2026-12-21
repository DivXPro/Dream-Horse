import { appConfig } from '../config.js'

export type AccountInfo = {
  mode: 'local' | 'cloud'
  authenticated: boolean
  user: { id: string; name: string; avatarUrl: string | null }
  plan: { id: string; label: string; status: 'active' | 'inactive' }
  features: { billing: boolean; signOut: boolean; managePlan: boolean }
  billingUrl: string | null
  helpUrl: string | null
  usage: { label: string; detail: string } | null
}

export const LOCAL_ACCOUNT: AccountInfo = {
  mode: 'local',
  authenticated: false,
  // 展示层的本地用户/套餐文案走 account.localUser / account.localPlan,
  // 跟随界面语言;这里不落任何语言的具体文案。
  user: { id: 'user_local', name: '', avatarUrl: null },
  plan: { id: 'local', label: '', status: 'active' },
  features: { billing: false, signOut: false, managePlan: false },
  billingUrl: null,
  helpUrl: null,
  usage: null,
}

async function request<T>(path: string, init?: RequestInit, fetchFn: typeof fetch = fetch): Promise<T> {
  const response = await fetchFn(`${appConfig.apiBase}${path}`, init)
  if (!response.ok) throw new Error(`account request failed with status ${response.status}`)
  return (await response.json()) as T
}

export function getAccount(fetchFn?: typeof fetch): Promise<AccountInfo> {
  return request<AccountInfo>('/account', undefined, fetchFn)
}

export function signOutAccount(fetchFn?: typeof fetch): Promise<void> {
  return request<void>('/account/sign-out', { method: 'POST' }, fetchFn)
}
