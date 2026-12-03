import {
  parseFilmManifest,
  type FilmPlayerSnapshot,
} from '@dreamloom/wrangler'
import type { MediaResolver } from '@dreamloom/wrangler/web'
import { createFilmPlayerView, createHttpPluginCatalog } from '@dreamloom/wrangler-player'
import '@dreamloom/wrangler-player/style.css'
import { htmlCallRenderer } from './html-call-renderer.js'

const params = new URLSearchParams(location.search)
const station = params.get('station')
const isCallSample = station !== 'corridor'
const isBlobCall = station === 'call-blob'
const callRenderer = params.get('callRenderer') === 'html' ? 'html' : 'canvas'
const host = document.getElementById('player')!
const simulateFailure = document.querySelector<HTMLInputElement>('#simulate-media-failure')!
const currentNode = document.getElementById('current-node')!
const hasKey = document.getElementById('has-key')!
const callStatus = document.getElementById('call-status')!
const trail = document.getElementById('trail')!
const startNode = document.querySelector<HTMLSelectElement>('#start-node')!
const rendererSwitch = document.getElementById('renderer-switch')!
simulateFailure.checked = params.get('failMediaOnce') === '1'

const manifestName = params.get('manifest') ?? 'manifest.json'
const manifestResponse = await fetch(new URL(manifestName, document.baseURI), { cache: 'no-store' })
if (!manifestResponse.ok) throw new Error(`Could not load ${manifestName}: ${manifestResponse.status}`)
const manifest = parseFilmManifest(await manifestResponse.json())
if (isBlobCall) {
  const flow = manifest.flows.find(({ id }) => id === 'call')
  const plugin = flow?.nodes.find(({ id }) => id === 'incoming')?.interactionPlugin
  if (!plugin) throw new Error('The Blob sample needs an incoming-call plugin reference.')
  plugin.id = 'incoming-call-blob'
}
const clips = new Map([
  ['call-clip', '/media/call.webm'],
  ['lobby-clip', '/media/intro.webm'],
  ['hallway-clip', '/media/hall.webm'],
])

const resolveMedia: MediaResolver = async (ref, { signal }) => {
  signal.throwIfAborted()
  if (simulateFailure.checked) {
    simulateFailure.checked = false
    throw new Error('Fixture resolver failed on its first call')
  }
  const url = clips.get(ref)
  if (!url) throw new Error(`Unknown media ref ${ref}`)
  return url
}

const diagnosticText = {
  missingEntry: '没有有效的入口节点。',
  missingTarget: '剧情连接指向了不存在的节点。',
  noAvailableExit: '当前节点没有可用出口。',
  automaticStepLimit: '自动推进次数已达到上限。',
  missingMediaAsset: '当前节点没有视频素材。',
} as const

const labels = {
  start: '开始播放',
  play: '继续播放',
  pause: '暂停',
  retry: '重试视频',
  controls: '视频控制',
  choices: '剧情选项',
  postClipChoices: '剧情选项',
  actions: '片中动作',
  unnamedChoice: (index: number) => `选项 ${index}`,
  selectedChoice: (label: string) => label
    ? `${isCallSample ? '已选择' : '已选择 · '}${label}`
    : '已选择',
  mediaFailed: '视频加载失败',
  autoplayBlocked: '浏览器阻止了自动播放，请再次开始。',
  emptyStage: '等待起播',
  diagnostic: (code: keyof typeof diagnosticText) => diagnosticText[code],
}

function pluginOptions() {
  if (!__WRANGLER_PLUGIN_ORIGIN__ || params.get('pluginCatalog') === 'default') return {}
  const base = new URL(__WRANGLER_PLUGIN_ORIGIN__)
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  return {
    pluginCatalog: createHttpPluginCatalog({
      window,
      url: new URL('catalog.json', base),
      trustedOrigins: [base.origin],
    }),
    trustedPluginOrigins: [base.origin],
  }
}

function formatStatus(snapshot: FilmPlayerSnapshot | undefined) {
  if (!snapshot) return '—'
  if (snapshot.pendingChoice) return '等待片尾'
  if (snapshot.ending) return '已结束'
  if (snapshot.actions.length) return '可交互'
  if (snapshot.options.length) return '来电中'
  return '—'
}

function renderState(snapshot: FilmPlayerSnapshot | undefined) {
  currentNode.textContent = snapshot?.current?.nodeId ?? '—'
  hasKey.textContent = String(snapshot?.globalValues.hasKey ?? false)
  callStatus.textContent = formatStatus(snapshot)
  trail.replaceChildren(...(snapshot?.trail ?? []).map(({ ref }) => {
    const item = document.createElement('li')
    item.textContent = `${ref.flowId}:${ref.nodeId}`
    return item
  }))
}

const startNodes = manifest.flows
  .filter(({ id }) => (id === 'call') === isCallSample)
  .flatMap((flow) => flow.nodes.map((node) => ({
    label: `${flow.name} / ${node.name}`,
    ref: { flowId: flow.id, nodeId: node.id },
  })))
for (const { label } of startNodes) startNode.add(new Option(label))

hasKey.closest('div')!.hidden = isCallSample
callStatus.closest('div')!.hidden = !isCallSample
rendererSwitch.hidden = !isCallSample || isBlobCall
if (!rendererSwitch.hidden) {
  rendererSwitch.querySelector(`[data-renderer="${callRenderer}"]`)?.setAttribute('aria-current', 'page')
}
if (isBlobCall || !isCallSample) {
  document.querySelector('.film-tabs a[aria-current]')!.removeAttribute('aria-current')
  document.querySelector(`.film-tabs a[href="?station=${station}"]`)!.setAttribute('aria-current', 'page')
}
if (isBlobCall) {
  document.getElementById('film-caption')!.textContent = '从 API 取来电卡源码，在浏览器中以 Blob 模块加载。'
  document.title = 'Wrangler 播放试验台 · 来电 · Blob'
} else if (!isCallSample) {
  document.getElementById('film-caption')!.textContent = '大厅在 0.5–3.5 秒开放选择，片尾结算。'
  document.title = 'Wrangler 播放试验台 · 走廊'
}

const player = createFilmPlayerView({
  container: host,
  manifest,
  resolveMedia,
  muted: true,
  labels,
  ...(!isCallSample && { startAt: { flowId: 'lobby', nodeId: 'intro' } }),
  ...pluginOptions(),
  ...(!isBlobCall && callRenderer === 'html' && {
    renderers: {
      'incoming-call@1.0.0': htmlCallRenderer,
    },
  }),
})
player.subscribe(({ film }) => renderState(film))

host.closest('section')!.addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || event.repeat
    || (event.target instanceof HTMLElement && event.target.closest('button, select, input'))) return
  const { mediaStatus, paused } = player.snapshot()
  if (mediaStatus !== 'ready' && mediaStatus !== 'playing' && mediaStatus !== 'blocked') return
  event.preventDefault()
  if (paused) void player.play()
  else player.pause()
})

document.getElementById('start-at-node')!.addEventListener('click', () => {
  const selected = startNodes[startNode.selectedIndex]
  if (selected) player.start(selected.ref)
})
