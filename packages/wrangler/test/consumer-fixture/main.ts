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
const isChallenges = station === 'challenges'
const isCallSample = station !== 'corridor' && !isChallenges
const isBlobCall = station === 'call-blob'
const isPathCall = station === 'call-paths'
const is3DCall = station === 'call-3d' || isPathCall
const rendererParam = params.get('callRenderer')
const callRenderer = is3DCall ? (rendererParam === 'default' ? 'default' : '3d') : (rendererParam === 'html' ? 'html' : 'canvas')
const host = document.getElementById('player')!
const simulateFailure = document.querySelector<HTMLInputElement>('#simulate-media-failure')!
const currentNode = document.getElementById('current-node')!
const hasKey = document.getElementById('has-key')!
const callStatus = document.getElementById('call-status')!
const callReply = document.getElementById('call-reply')!
const workshopVariables = [
  ['answeredCall', document.getElementById('answered-call')!],
  ['agrees', document.getElementById('agrees')!],
  ['trust', document.getElementById('trust')!],
] as const
const trail = document.getElementById('trail')!
const startNode = document.querySelector<HTMLSelectElement>('#start-node')!
const rendererSwitch = document.getElementById('renderer-switch')!
simulateFailure.checked = params.get('failMediaOnce') === '1'

const manifestName = params.get('manifest')
  ?? (isChallenges ? 'challenges.json' : isPathCall ? 'wrangler-plugins/samples/phone-paths.json'
    : is3DCall ? 'call-3d.json' : 'manifest.json')
const workshopSample = /^wrangler-plugins\/samples\/phone(?:-paths)?\.json$/.test(manifestName)
const manifestResponse = await fetch(new URL(manifestName, document.baseURI), { cache: 'no-store' })
if (!manifestResponse.ok) throw new Error(`Could not load ${manifestName}: ${manifestResponse.status}`)
const manifest = parseFilmManifest(await manifestResponse.json())
const callNode = manifest.flows.find(({ id }) => id === 'call')?.nodes.find(({ id }) => id === 'incoming')
if (isBlobCall && callNode?.interactionPlugin) callNode.interactionPlugin.id = 'incoming-call-blob'
if (!isPathCall && callRenderer === 'default' && callNode) delete callNode.interactionPlugin

const clips = new Map([
  ['call-clip', workshopSample ? '/wrangler-plugins/samples/phone.webm' : '/media/call.webm'],
  ['call-dialogue', '/call-dialogue.mp3'],
  ['reply-parking', '/call-reply-parking.mp3'],
  ['reply-wait', '/call-reply-wait.mp3'],
  ['reply-a', '/call-reply-parking.mp3'],
  ['reply-b', '/call-reply-wait.mp3'],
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
  invalidEffect: '变量更新失败。',
} as const

const labels = {
  start: '开始播放',
  play: '继续播放',
  pause: '暂停',
  retry: '重试视频',
  controls: '视频控制',
  choices: '剧情选项',
  postClipChoices: '剧情选项',
  followUpChoices: '后续选择',
  actions: '片中动作',
  challengeOpen: '打开交互',
  challengeCode: '密码',
  challengeSubmit: '提交密码',
  challengeDraw: '抽卡',
  challengeClose: '返回影片',
  challengeAttempts: (count: number) => `剩余 ${count} 次`,
  challengeInvalid: '请输入指定长度的数字密码。',
  challengeUnlocked: '已解锁',
  challengeIncorrect: '密码错误',
  challengeLocked: '尝试次数已用完',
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
  if (snapshot.interactionPath && snapshot.interactionPath.phase !== 'closed') return '通话中'
  if (snapshot.ending) return '已结束'
  if (snapshot.actions.length) return '可交互'
  if (snapshot.options.length || snapshot.pathOptions?.length) return '来电中'
  return '—'
}

function renderState(snapshot: FilmPlayerSnapshot | undefined) {
  currentNode.textContent = snapshot?.current?.nodeId ?? '—'
  hasKey.textContent = String(snapshot?.globalValues.hasKey ?? false)
  callStatus.textContent = formatStatus(snapshot)
  const reply = snapshot?.globalValues.callReply
  callReply.textContent = snapshot?.interactionPath?.isLeaf ? snapshot.interactionPath.label
    : reply === 1 ? '我去停车场' : reply === 2 ? '你先说怎么了' : '—'
  if (workshopSample) {
    for (const [id, element] of workshopVariables) element.textContent = String(snapshot?.globalValues[id] ?? '—')
  }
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
callReply.closest('div')!.hidden = !is3DCall
for (const [, element] of workshopVariables) element.closest('div')!.hidden = !workshopSample
rendererSwitch.hidden = !isCallSample || isBlobCall || isPathCall
if (!rendererSwitch.hidden) {
  rendererSwitch.querySelectorAll<HTMLAnchorElement>('[data-renderer]').forEach((link) => {
    const for3D = link.dataset.renderer === '3d' || link.dataset.renderer === 'default'
    link.hidden = for3D !== is3DCall
    if (link.dataset.renderer === callRenderer) link.setAttribute('aria-current', 'page')
  })
}
if (isBlobCall || is3DCall || !isCallSample) {
  document.querySelector('.film-tabs a[aria-current]')!.removeAttribute('aria-current')
  document.querySelector(`.film-tabs a[href="?station=${station}"]`)!.setAttribute('aria-current', 'page')
}
if (isBlobCall) {
  document.getElementById('film-caption')!.textContent = '从 API 取来电卡源码，在浏览器中以 Blob 模块加载。'
  document.title = 'Wrangler 播放试验台 · 来电 · Blob'
} else if (is3DCall) {
  document.getElementById('film-caption')!.textContent = '接听后听完林遥的话，再选择你的回应。'
  document.title = 'Wrangler 播放试验台 · 来电 · 3D 手机'
} else if (isChallenges) {
  document.getElementById('film-caption')!.textContent = '解开保险柜后抽一张牌，结果将在片尾影响走向。'
  document.title = 'Wrangler 播放试验台 · 密码与抽卡'
} else if (!isCallSample) {
  document.getElementById('film-caption')!.textContent = '大厅在 0.5–3.5 秒开放选择，片尾结算。'
  document.title = 'Wrangler 播放试验台 · 走廊'
}

const player = createFilmPlayerView({
  container: host,
  manifest,
  resolveMedia,
  muted: true,
  interactionAudioMuted: false,
  labels,
  ...(!isCallSample && !isChallenges && { startAt: { flowId: 'lobby', nodeId: 'intro' } }),
  ...pluginOptions(),
  ...(!rendererSwitch.hidden && callRenderer === 'html' && {
    renderers: {
      'incoming-call@1.0.0': htmlCallRenderer,
    },
  }),
})
player.subscribe(({ film }) => renderState(film))

if (isChallenges) {
  const controls = document.getElementById('checkpoint-controls')!
  const save = document.querySelector<HTMLButtonElement>('#save-checkpoint')!
  const restore = document.querySelector<HTMLButtonElement>('#restore-checkpoint')!
  const status = document.getElementById('checkpoint-status')!
  const key = 'wrangler-playground:challenges:checkpoint'
  controls.hidden = false
  restore.disabled = sessionStorage.getItem(key) === null
  player.subscribe(({ film }) => { save.disabled = !film })
  save.onclick = () => {
    const checkpoint = player.checkpoint()
    if (!checkpoint) return
    sessionStorage.setItem(key, JSON.stringify(checkpoint))
    restore.disabled = false
    status.textContent = '已保存'
  }
  restore.onclick = () => {
    const saved = sessionStorage.getItem(key)
    if (!saved) return
    try {
      player.restore(JSON.parse(saved))
      status.textContent = '已恢复'
    } catch {
      status.textContent = '进度无法恢复'
    }
  }
}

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
