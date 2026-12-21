import { useCallback, useEffect, useState } from 'react'
import { isCanvasWorkspaceId, type NodeRef } from '@dreamloom/script-core'

import { hasDesktopStageGuard } from './stage/desktopNavigation.js'

export type StoryboardTab = 'board' | 'canvas' | 'table'
export type StageProductionOrigin = { episodeId: string; sceneId: string; rollId: string }
export type InteractiveNodeRef = NodeRef
export type ExtensionsSection = 'plugins' | 'skills' | 'stage-packs'

export type AppRoute =
  | { name: 'home' }
  | { name: 'dramas' }
  | { name: 'media' }
  | { name: 'canvas'; canvasId?: string }
  | { name: 'interactionWorkshop'; component?: { id: string; version: string } }
  | { name: 'stageGlobal'; fromDramaId?: string }
  | { name: 'stageDrama'; dramaId?: string }
  | { name: 'stageEditor'; sceneId: string; dramaId?: string; productionOrigin?: StageProductionOrigin; canvasOrigin?: true; canvasId?: string }
  | { name: 'settings' }
  | { name: 'customize'; section: ExtensionsSection; extensionId?: string }
  | { name: 'start'; dramaId?: string }
  | { name: 'outline'; dramaId?: string; episodeId?: string; flowId?: string }
  | { name: 'blueprint'; dramaId?: string }
  | { name: 'script'; dramaId?: string; episodeId?: string; sceneId?: string; view?: 'paged'; nodeRef?: InteractiveNodeRef; flowId?: string; trial?: true }
  | { name: 'storyboard'; dramaId?: string; episodeId?: string; tab?: StoryboardTab; sceneId?: string; nodeRef?: InteractiveNodeRef; flowId?: string }
  | { name: 'characters'; dramaId?: string }
  | { name: 'sets'; dramaId?: string }
  | { name: 'props'; dramaId?: string }
  | { name: 'worldbuilding'; dramaId?: string }
  | { name: 'production'; dramaId?: string; episodeId?: string; sceneId?: string; rollId?: string }

const STORYBOARD_TABS: readonly StoryboardTab[] = ['board', 'canvas', 'table']
const DRAMA_ROUTE_NAMES = new Set([
  'start',
  'outline',
  'blueprint',
  'script',
  'storyboard',
  'characters',
  'sets',
  'props',
  'worldbuilding',
  'production',
  'stageDrama',
])

const LEGACY_PATH_PREFIXES = ['#/scripts', '#/workspaces'] as const
const DRAMA_PATH_PREFIX = '#/dramas'
const LEGACY_SETS_PATH = /^(#\/dramas\/[^/]+)\/locations(?=\/|\?|$)/
const LEGACY_WORLDBUILDING_PATH = /^(#\/dramas\/[^/]+)\/worldview(?=\/|\?|$)/

/**
 * 旧路径 `#/scripts[/...]`（改名前）与 `#/workspaces/<id>/stage`（3D 场景旧入口）
 * 一次迁移到 `#/dramas[/...]`，保留子路径与查询串；非旧路径返回 null。
 */
export function migrateLegacyHash(hash: string): string | null {
  if (LEGACY_SETS_PATH.test(hash)) return hash.replace(LEGACY_SETS_PATH, '$1/sets')
  if (LEGACY_WORLDBUILDING_PATH.test(hash)) {
    return hash.replace(LEGACY_WORLDBUILDING_PATH, '$1/worldbuilding')
  }
  for (const prefix of LEGACY_PATH_PREFIXES) {
    if (hash === prefix || hash.startsWith(`${prefix}/`) || hash.startsWith(`${prefix}?`)) {
      return `${DRAMA_PATH_PREFIX}${hash.slice(prefix.length)}`
    }
  }
  return null
}

/** 读取当前 hash；命中旧路径时就地 replaceState 改写，不额外留一条历史记录。 */
function resolveHash(): string {
  const migrated = migrateLegacyHash(location.hash)
  if (!migrated) return location.hash
  history.replaceState(null, '', migrated)
  return migrated
}

export function dramaIdFromHash(hash = location.hash): string | null {
  const path = (migrateLegacyHash(hash) ?? hash).split('?')[0] ?? ''
  const match = /^#\/dramas\/([^/?#]+)/.exec(path)
    ?? /^#\/dramas\/([^/?#]+)\/stage$/.exec(path)
  return match?.[1] ? decodeURIComponent(match[1]) : null
}

export function parseHash(hash = resolveHash()): AppRoute {
  const parts = hash.split('?')
  const path = parts[0] || '#/'
  const query = parts[1]
  const params = new URLSearchParams(query ?? '')
  const flowId = params.get('flow')
  const nodeId = params.get('node')
  const nodeRef = flowId && nodeId ? { flowId, nodeId } : undefined
  const flowRef = flowId && !nodeRef ? { flowId } : {}
  const paged = params.get('view') === 'paged'
  if (path === '#/dramas') return { name: 'dramas' }
  if (path === '#/media') return { name: 'media' }
  if (path === '#/canvas') return { name: 'canvas' }
  const canvasStage = /^#\/canvas\/stage\/([^/]+)$/.exec(path)
  if (canvasStage?.[1]) return { name: 'stageEditor', sceneId: decodeURIComponent(canvasStage[1]), canvasOrigin: true }
  const canvas = /^#\/canvas\/([^/]+)(?:\/stage\/([^/]+))?$/.exec(path)
  if (canvas?.[1] && isCanvasWorkspaceId(canvas[1])) {
    const canvasId = canvas[1]
    return canvas[2]
      ? { name: 'stageEditor', sceneId: decodeURIComponent(canvas[2]), canvasOrigin: true, canvasId }
      : { name: 'canvas', canvasId }
  }
  if (path === '#/interaction-workshop') return { name: 'interactionWorkshop' }
  const component = /^#\/interaction-workshop\/([a-z][a-z0-9-]*)\/(\d+\.\d+\.\d+)$/.exec(path)
  if (component?.[1] && component[2]) {
    return { name: 'interactionWorkshop', component: { id: component[1], version: component[2] } }
  }
  if (path === '#/stage' || path === '#/3d') {
    const fromDramaId = params.get('from')
    return fromDramaId ? { name: 'stageGlobal', fromDramaId } : { name: 'stageGlobal' }
  }
  if (path === '#/settings') return { name: 'settings' }
  if (path === '#/customize' || path === '#/plugins') return { name: 'customize', section: 'plugins' }
  if (path === '#/customize/stage-packs') return { name: 'customize', section: 'stage-packs' }
  if (path === '#/customize/skills' || path === '#/skills') return { name: 'customize', section: 'skills' }
  const extension = /^#\/customize\/(plugins|skills|stage-packs)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(path)
  if (extension?.[2]) {
    return { name: 'customize', section: extension[1] === 'stage-packs' ? 'stage-packs' : extension[1] === 'skills' ? 'skills' : 'plugins', extensionId: extension[2] }
  }
  const stageDrama = /^#\/dramas\/([^/]+)\/stage$/.exec(path)
  if (stageDrama?.[1]) return { name: 'stageDrama', dramaId: decodeURIComponent(stageDrama[1]) }
  const stageEditor = /^#\/stage\/([^/]+)$/.exec(path)
  if (stageEditor?.[1]) return { name: 'stageEditor', sceneId: decodeURIComponent(stageEditor[1]) }
  if (path === '#/' || path === '#' || path === '') return { name: 'home' }

  const scriptIndex = /^#\/dramas\/([^/]+)(?:\/(.*))?$/.exec(path)
  if (!scriptIndex?.[1]) return { name: 'home' }
  const dramaId = decodeURIComponent(scriptIndex[1])
  const rest = scriptIndex[2] ?? ''
  if (!rest) return { name: 'script', dramaId }
  const scopedStage = /^stage\/([^/]+)$/.exec(rest)
  if (scopedStage?.[1]) {
    const episodeId = params.get('episode')
    const sceneId = params.get('scene')
    const rollId = params.get('roll')
    return {
      name: 'stageEditor',
      dramaId,
      sceneId: decodeURIComponent(scopedStage[1]),
      ...(episodeId && sceneId && rollId ? { productionOrigin: { episodeId, sceneId, rollId } } : {}),
    }
  }
  if (rest === 'start') return { name: 'start', dramaId }
  if (rest === 'script') {
    const sceneId = params.get('scene')
    return {
      name: 'script',
      dramaId,
      ...(sceneId ? { sceneId } : {}),
      ...(paged ? { view: 'paged' as const } : {}),
      ...(nodeRef ? { nodeRef, ...(params.get('trial') === '1' && { trial: true as const }) } : flowRef),
    }
  }
  if (rest === 'blueprint') return { name: 'blueprint', dramaId }
  const outline = /^outline(?:\/([^/]+))?$/.exec(rest)
  if (outline) {
    return {
      name: 'outline',
      dramaId,
      ...(outline[1] ? { episodeId: decodeURIComponent(outline[1]) } : flowId ? { flowId } : {}),
    }
  }
  if (rest === 'characters') return { name: 'characters', dramaId }
  if (rest === 'sets') return { name: 'sets', dramaId }
  if (rest === 'props') return { name: 'props', dramaId }
  if (rest === 'worldbuilding') return { name: 'worldbuilding', dramaId }
  const production = /^production(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(rest)
  if (production) {
    const rollId = params.get('roll')
    return {
      name: 'production',
      dramaId,
      ...(production[1] ? { episodeId: decodeURIComponent(production[1]) } : {}),
      ...(production[2] ? { sceneId: decodeURIComponent(production[2]) } : {}),
      ...(rollId && production[2] ? { rollId } : {}),
    }
  }
  if (rest === 'storyboard') {
    const tab = STORYBOARD_TABS.find((item) => item === params.get('tab'))
    return nodeRef
      ? { name: 'storyboard', dramaId, nodeRef, ...(tab && tab !== 'canvas' ? { tab } : {}) }
      : { name: 'storyboard', dramaId, tab: tab ?? 'board', ...flowRef }
  }
  const storyboard = /^storyboard(?:\/([^/]+))?(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(rest)
  if (storyboard) {
    const tab = STORYBOARD_TABS.find((item) => item === storyboard[2]) ?? 'board'
    return {
      name: 'storyboard',
      dramaId,
      ...(storyboard[1] ? { episodeId: decodeURIComponent(storyboard[1]) } : {}),
      tab,
      ...(tab === 'canvas' && storyboard[3] ? { sceneId: decodeURIComponent(storyboard[3]) } : {}),
    }
  }
  const episode = /^episodes\/([^/]+)(?:\/([^/]+))?$/.exec(rest)
  if (episode?.[1]) {
    return {
      name: 'script',
      dramaId,
      episodeId: decodeURIComponent(episode[1]),
      ...(episode[2] ? { sceneId: decodeURIComponent(episode[2]) } : {}),
      ...(paged ? { view: 'paged' as const } : {}),
    }
  }
  return { name: 'script', dramaId, ...(paged ? { view: 'paged' as const } : {}) }
}

export function buildHash(route: AppRoute): string {
  if (route.name === 'home') return '#/'
  if (route.name === 'dramas') return '#/dramas'
  if (route.name === 'media') return '#/media'
  if (route.name === 'canvas') return route.canvasId ? `#/canvas/${encodeURIComponent(route.canvasId)}` : '#/canvas'
  if (route.name === 'interactionWorkshop') {
    const component = route.component
    return component ? `#/interaction-workshop/${component.id}/${component.version}` : '#/interaction-workshop'
  }
  if (route.name === 'stageGlobal') {
    return route.fromDramaId ? `#/stage?${new URLSearchParams({ from: route.fromDramaId })}` : '#/stage'
  }
  if (route.name === 'settings') return '#/settings'
  if (route.name === 'customize') {
    if (route.extensionId) return `#/customize/${route.section}/${route.extensionId}`
    return route.section === 'plugins' ? '#/customize' : `#/customize/${route.section}`
  }
  if (route.name === 'stageEditor') {
    if (route.canvasOrigin) return `${buildHash({ name: 'canvas', ...(route.canvasId && { canvasId: route.canvasId }) })}/stage/${encodeURIComponent(route.sceneId)}`
    const prefix = route.dramaId ? `#/dramas/${encodeURIComponent(route.dramaId)}` : '#'
    const origin = route.dramaId ? route.productionOrigin : undefined
    const query = origin
      ? `?${new URLSearchParams({ episode: origin.episodeId, scene: origin.sceneId, roll: origin.rollId })}`
      : ''
    return `${prefix}/stage/${encodeURIComponent(route.sceneId)}${query}`
  }
  const dramaId = route.dramaId
  if (!dramaId) return '#/dramas'
  if (route.name === 'stageDrama') return `#/dramas/${encodeURIComponent(dramaId)}/stage`
  const base = `#/dramas/${encodeURIComponent(dramaId)}`
  switch (route.name) {
    case 'start':
      return `${base}/start`
    case 'outline':
      return route.episodeId
        ? `${base}/outline/${encodeURIComponent(route.episodeId)}`
        : `${base}/outline${route.flowId ? `?${new URLSearchParams({ flow: route.flowId })}` : ''}`
    case 'blueprint':
      return `${base}/blueprint`
    case 'script': {
      const query = new URLSearchParams()
      if (!route.episodeId && route.sceneId) query.set('scene', route.sceneId)
      if (!route.episodeId && route.nodeRef) {
        query.set('flow', route.nodeRef.flowId)
        query.set('node', route.nodeRef.nodeId)
        if (route.trial) query.set('trial', '1')
      } else if (!route.episodeId && route.flowId) {
        query.set('flow', route.flowId)
      }
      if (route.view === 'paged') query.set('view', 'paged')
      const path = route.episodeId
        ? `/episodes/${encodeURIComponent(route.episodeId)}${route.sceneId ? `/${encodeURIComponent(route.sceneId)}` : ''}`
        : '/script'
      return `${base}${path}${query.size ? `?${query}` : ''}`
    }
    case 'storyboard': {
      if (!route.episodeId) {
        const query = new URLSearchParams()
        if (route.nodeRef) {
          query.set('flow', route.nodeRef.flowId)
          query.set('node', route.nodeRef.nodeId)
        } else if (route.flowId) {
          query.set('flow', route.flowId)
        }
        if (route.tab && route.tab !== (route.nodeRef ? 'canvas' : 'board')) query.set('tab', route.tab)
        return `${base}/storyboard${query.size ? `?${query}` : ''}`
      }
      const tab = route.tab ?? 'board'
      const scene = tab === 'canvas' && route.sceneId ? `/${encodeURIComponent(route.sceneId)}` : ''
      return `${base}/storyboard/${encodeURIComponent(route.episodeId)}/${tab}${scene}`
    }
    case 'production':
      return route.episodeId
        ? `${base}/production/${encodeURIComponent(route.episodeId)}${
            route.sceneId ? `/${encodeURIComponent(route.sceneId)}${route.rollId ? `?${new URLSearchParams({ roll: route.rollId })}` : ''}` : ''
          }`
        : `${base}/production`
    case 'characters':
      return `${base}/characters`
    case 'sets':
      return `${base}/sets`
    case 'props':
      return `${base}/props`
    case 'worldbuilding':
      return `${base}/worldbuilding`
  }
}

export function isCanvasRoute(route: AppRoute): boolean {
  return route.name === 'canvas' || (route.name === 'stageEditor' && !!route.canvasOrigin)
}

export function useHashRoute() {
  const [route, setRoute] = useState<AppRoute>(() => parseHash())
  useEffect(() => {
    const onChange = () => setRoute(parseHash())
    addEventListener('hashchange', onChange)
    return () => removeEventListener('hashchange', onChange)
  }, [])
  const navigate = useCallback((next: AppRoute, { replace = false }: { replace?: boolean } = {}) => {
    const dramaId =
      next.name === 'home' || next.name === 'dramas' || next.name === 'media' || next.name === 'stageGlobal' || next.name === 'stageEditor' || next.name === 'settings'
        ? undefined
        : ('dramaId' in next ? next.dramaId : undefined)
          ?? ('dramaId' in route ? route.dramaId : undefined)
    const target = DRAMA_ROUTE_NAMES.has(next.name) && dramaId ? { ...next, dramaId } : next
    const hash = buildHash(target)
    if (replace) location.replace(hash)
    else location.hash = hash
    if (!hasDesktopStageGuard()) setRoute(parseHash())
  }, [route])
  return { route, navigate }
}
