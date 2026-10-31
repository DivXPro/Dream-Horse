import { appConfig } from '../config.js'

export type WorkspaceSummary = {
  id: string
  name: string
  createdAt: number
}

function apiUrl(path: string): string {
  const root = appConfig.apiBase.replace(/\/$/, '')
  return `${root}${path}`
}

export async function listWorkspaces(fetchFn: typeof fetch = fetch): Promise<WorkspaceSummary[]> {
  const response = await fetchFn(apiUrl('/workspaces'))
  if (!response.ok) throw new Error('作品列表加载失败')
  const body = (await response.json()) as { workspaces?: WorkspaceSummary[] }
  return body.workspaces ?? []
}

export async function createWorkspace(
  name: string,
  fetchFn: typeof fetch = fetch,
): Promise<WorkspaceSummary> {
  const response = await fetchFn(apiUrl('/workspaces'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { error?: { message?: string } }
      | null
    throw new Error(body?.error?.message ?? '剧本创建失败')
  }
  return (await response.json()) as WorkspaceSummary
}

export async function renameWorkspace(
  id: string,
  name: string,
  fetchFn: typeof fetch = fetch,
): Promise<WorkspaceSummary> {
  const response = await fetchFn(apiUrl(`/workspaces/${encodeURIComponent(id)}`), {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message ?? '剧本重命名失败')
  }
  return (await response.json()) as WorkspaceSummary
}

export async function deleteWorkspace(
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  const response = await fetchFn(apiUrl(`/workspaces/${encodeURIComponent(id)}`), {
    method: 'DELETE',
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message ?? '剧本删除失败')
  }
}
