import { magpieApiKeyFor } from '@dreamloom/agent-runtime/agent/llm/magpie'

type MagpieModel = { id: string; name: string }

export type MagpieCatalog = {
  status: 'ready' | 'unreachable' | 'unauthorized' | 'error'
  models: MagpieModel[]
}

export async function discoverMagpie(baseUrl: string, apiKey?: string): Promise<MagpieCatalog> {
  const init = { signal: AbortSignal.timeout(2_500), redirect: 'error' } as const
  let modelsUrl: URL
  try {
    const base = new URL(baseUrl)
    const path = base.pathname.replace(/\/+$/, '')
    const helloUrl = new URL(base)
    helloUrl.pathname = `${path.replace(/\/v1$/, '')}/api/hello`
    const response = await fetch(helloUrl.toString(), init)
    if (!response.ok || (await response.json())?.name !== 'magpie') {
      return { status: 'unreachable', models: [] }
    }
    modelsUrl = base
    modelsUrl.pathname = `${path}/models`
  } catch {
    return { status: 'unreachable', models: [] }
  }

  try {
    const key = magpieApiKeyFor(baseUrl, apiKey)
    const response = await fetch(modelsUrl.toString(), {
      ...init,
      headers: {
        'user-agent': 'DreamHorse',
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
    })
    if (response.status === 401 || response.status === 403) {
      return { status: 'unauthorized', models: [] }
    }
    if (!response.ok) return { status: 'error', models: [] }
    const body = await response.json() as { data?: { id?: unknown; name?: unknown }[] } | null
    if (!Array.isArray(body?.data)) return { status: 'error', models: [] }
    const models = new Map<string, MagpieModel>()
    for (const model of body.data) {
      const id = model?.id
      if (typeof id !== 'string' || !id || id.length > 200 || models.has(id)) continue
      const name = typeof model.name === 'string' && model.name.trim() ? model.name.trim() : id
      models.set(id, { id, name })
    }
    return { status: 'ready', models: [...models.values()] }
  } catch {
    return { status: 'error', models: [] }
  }
}
