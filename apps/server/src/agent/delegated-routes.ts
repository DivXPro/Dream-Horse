const interactionGuidePath = '/agent/interaction-component-guide'
const storyboardImageJobsPath = '/agent/sessions/:sessionId/storyboard-image-jobs'

const read = new Set([
  '', '/snapshot', '/updates', '/preferences',
  '/episode-outlines',
  '/image-gen/providers', '/video-gen/providers',
  '/image-gen/jobs/:id', '/video-gen/jobs/:id',
  '/agent/asset-catalog',
  interactionGuidePath,
  '/agent/assets/:id',
  '/agent/sessions/:sessionId/messages',
  '/agent/sessions/:sessionId/attachments',
  '/agent/sessions/:sessionId/attachments/:attachmentId/content',
])
const put = new Set([
  '/preferences/:key', '/agent/sessions/:sessionId/messages', '/image-gen/entity-image',
  '/episode-outlines/:episodeId',
])
const remove = new Set(['/episode-outlines/:episodeId'])

for (const collection of ['/characters', '/characters/relations', '/sets', '/sets/relations', '/props', '/worldbuilding-settings']) {
  read.add(collection)
  put.add(`${collection}/:id`)
  remove.add(`${collection}/:id`)
}

const methods: Record<string, ReadonlySet<string>> = {
  GET: read,
  PUT: put,
  DELETE: remove,
  POST: new Set([
    '/updates', '/history/batches', '/image-gen/jobs', '/image-gen/character-look-jobs',
    '/image-gen/entity-image-jobs', '/video-gen/jobs', storyboardImageJobsPath,
  ]),
}

const dramaPrefix = '/api/dramas/:dramaId'

export const interactionComponentGuideRoute = `${dramaPrefix}${interactionGuidePath}`
export const storyboardImageJobsRoute = `${dramaPrefix}${storyboardImageJobsPath}`
export const agentMcpRoute = `${dramaPrefix}/agent/sessions/:sessionId/mcp`
export const cameraExportRoute = `${dramaPrefix}/agent/camera-exports`
export const cameraScenesRoute = `${dramaPrefix}/scenes3d`
export const cameraSceneCatalogRoute = `${cameraScenesRoute}/:sceneId/catalog`
export const cameraSceneDuplicateRoute = `${dramaPrefix}/scenes3d/:sceneId/duplicate`
export const agentMcpCredentialsRoute = `${agentMcpRoute}/credentials`
export const agentMcpRefreshRoute = `${agentMcpCredentialsRoute}/refresh`

export function isDelegatedAgentRoute(method: string, route: string | undefined, mcp = false): boolean {
  return (route === dramaPrefix || !!route?.startsWith(`${dramaPrefix}/`))
    && (!mcp || route !== `${dramaPrefix}/agent/sessions/:sessionId/messages`)
    && (methods[method]?.has(route.slice(dramaPrefix.length)) ?? false)
}

export function isDelegatedCameraStudioRoute(method: string, route: string | undefined): boolean {
  return (method === 'GET' && route === cameraScenesRoute)
    || (method === 'POST' && (route === cameraScenesRoute || route === cameraExportRoute || route === cameraSceneCatalogRoute || route === cameraSceneDuplicateRoute))
}
