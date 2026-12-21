import { readMagpieModels, type MagpieModelCatalog } from '@dreamloom/agent-runtime/agent/llm/magpie'

export async function discoverMagpie(baseUrl: string, apiKey?: string): Promise<MagpieModelCatalog | { status: 'unreachable'; models: [] }> {
  const init = { signal: AbortSignal.timeout(2_500), redirect: 'error' } as const
  try {
    const helloUrl = new URL(baseUrl)
    const path = helloUrl.pathname.replace(/\/+$/, '')
    helloUrl.pathname = `${path.replace(/\/v1$/, '')}/api/hello`
    const response = await fetch(helloUrl.toString(), init)
    if (!response.ok || (await response.json())?.name !== 'magpie') {
      return { status: 'unreachable', models: [] }
    }
  } catch {
    return { status: 'unreachable', models: [] }
  }
  return readMagpieModels(baseUrl, apiKey, init.signal)
}
