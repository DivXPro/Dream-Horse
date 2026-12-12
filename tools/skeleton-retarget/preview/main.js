import { prepareImport } from '../workflow/index.ts'
import { conversionArchive } from '../workflow/archive.ts'
import { encodeGlb } from '../gltf/index.ts'
import { zipSync } from 'three/addons/libs/fflate.module.js'
import { filePath, readDocument } from './resources.js'
import { createViewer } from './viewer.js'

const $ = id => document.getElementById(id)
const kindName = { model: '模型', animation: '动作', pose: '静态姿势' }
const status = message => { $('status').textContent = message }
let revision = 0, selection = 0, session, selected, ready = false, preparing = false
let source, target, reference, archive, currentFrame = 0
const cancelled = new Set(), confirmed = new Map(), angles = new Map()
const viewer = createViewer(document.querySelector('canvas'), ({ time, duration, playing }) => {
  const fps = $('fps').valueAsNumber || 1
  const last = Math.ceil(duration * fps)
  currentFrame = time === duration ? last : Math.floor(time * fps + 1e-6)
  $('timeline').max = String(last)
  $('timeline').value = String(currentFrame)
  $('frame').textContent = `${currentFrame} / ${last} 帧`
  $('play').textContent = playing ? '暂停' : '播放'
})

function fileGroup(label, optional = false) {
  const group = document.createElement('div')
  group.className = 'file-group'
  group.innerHTML = '<strong></strong><label class="pick">选择文件<input type="file" multiple></label><label class="pick">选择目录<input type="file" webkitdirectory multiple></label><div class="file-name">未选择</div><select hidden></select>'
  group.querySelector('strong').textContent = label
  const selector = group.querySelector('select')
  selector.setAttribute('aria-label', label + '主文件')
  const state = { files: [], entry: undefined }
  function select() {
    state.entry = state.files.find(file => filePath(file) === selector.value)
    group.querySelector('.file-name').textContent = state.entry?.name ?? '缺少 GLB 或 glTF 主文件'
    invalidate()
  }
  for (const input of group.querySelectorAll('input')) {
    input.setAttribute('aria-label', label + (input.webkitdirectory ? '目录' : '文件'))
    input.onchange = () => {
      state.files = Array.from(input.files)
      const entries = state.files.filter(file => /\.(glb|gltf)$/i.test(file.name))
      selector.replaceChildren(...entries.map(file => new Option(filePath(file), filePath(file))))
      selector.hidden = entries.length < 2
      input.value = ''
      select()
    }
  }
  selector.onchange = select
  if (optional) {
    const clear = document.createElement('button')
    clear.textContent = '清除参考模型'
    clear.onclick = () => {
      state.files = []
      state.entry = undefined
      selector.replaceChildren()
      selector.hidden = true
      group.querySelector('.file-name').textContent = '未选择'
      invalidate()
    }
    group.append(clear)
  }
  $('inputs').append(group)
  return state
}
source = fileGroup('源资产')
target = fileGroup('目标模型')
reference = fileGroup('源参考模型（可选）', true)

function updateActions() {
  $('prepare').disabled = preparing || !source.entry || !target.entry || !($('scale').valueAsNumber > 0) ||
    !($('fps').valueAsNumber > 0 && $('fps').valueAsNumber <= 240)
  $('cancel').disabled = !selected || cancelled.has(selected.id)
  $('confirm').disabled = !ready || confirmed.has(selected?.id)
  $('download').disabled = !ready || !confirmed.has(selected?.id)
}
function clearView() {
  selection++
  viewer.clear()
  selected = undefined
  ready = false
  angles.clear()
  $('transport').hidden = $('posing').hidden = $('diagnostics').hidden = true
  $('empty').hidden = false
  $('empty').textContent = '生成预览后可在此查看模型与动作'
  $('title').textContent = '三维预览'
}
function discard(old, skipped) {
  for (const item of old?.items ?? []) if (!skipped.has(item.id)) old.cancel(item.id)
}
function invalidate() {
  revision++
  preparing = false
  discard(session, cancelled)
  session = undefined
  archive = undefined
  cancelled.clear()
  confirmed.clear()
  clearView()
  $('items').replaceChildren()
  status(source.entry && target.entry ? '请生成当前设置的预览。' : '请选择源文件和目标模型。')
  updateActions()
}
function drawItems() {
  $('items').replaceChildren(...session.items.map(item => {
    const button = document.createElement('button')
    const suffix = cancelled.has(item.id) ? '（已取消）' : item.error ? '（错误）' : confirmed.has(item.id) ? '（已确认）' : ''
    button.textContent = `${kindName[item.kind]} · ${item.name}${suffix}`
    button.disabled = cancelled.has(item.id)
    button.setAttribute('aria-current', String(item === selected))
    button.onclick = () => choose(item)
    return button
  }))
}
function syncAngles() {
  const values = angles.get($('bone').selectedIndex) ?? [0, 0, 0]
  document.querySelectorAll('#angles input').forEach((input, index) => { input.value = String(values[index]) })
}
async function choose(item) {
  clearView()
  const ticket = selection
  selected = item
  drawItems()
  updateActions()
  $('title').textContent = kindName[item.kind] + ' · ' + item.name
  const notes = [...(item.error ? [item.error] : []), ...item.warnings]
  $('diagnostics').querySelector('ul').replaceChildren(...notes.map(text => {
    const li = document.createElement('li')
    li.textContent = text
    return li
  }))
  $('diagnostics').hidden = !notes.length
  $('diagnostics').querySelector('summary').textContent = item.error ? '转换错误' : '转换警告（' + notes.length + '）'
  $('diagnostics').open = Boolean(item.error)
  $('empty').textContent = item.error ? '转换失败' : '正在载入三维预览…'
  status(item.error || '正在载入预览…')
  if (item.error) return
  try {
    const bones = await viewer.show(session.preview(item.id), item.kind)
    if (ticket !== selection) return
    session.previewReady(item.id)
    $('empty').hidden = true
    $('transport').hidden = item.kind !== 'animation'
    $('posing').hidden = item.kind !== 'model' || !bones.length
    $('bone').replaceChildren(...bones.map((name, index) => new Option(name, String(index))))
    syncAngles()
    ready = true
    status(confirmed.has(item.id) ? '此项已确认，可下载 ZIP。' :
      item.warnings.length ? '预览已载入，请检查转换警告后确认。' : '预览已载入。')
  } catch (error) {
    if (ticket !== selection) return
    viewer.clear()
    $('empty').textContent = '预览载入失败'
    status(error.message)
  }
  updateActions()
}

$('prepare').onclick = async () => {
  invalidate()
  const ticket = revision
  preparing = true
  updateActions()
  status('正在读取资源并转换…')
  const parameters = { sourceUnitScale: $('scale').valueAsNumber, sampleRate: $('fps').valueAsNumber,
    rootMotion: $('motion').value, inputKind: $('input-kind').value }
  try {
    const [input, destination, sourceReference] = await Promise.all([source, target, reference].map(
      ({ entry, files }) => entry && readDocument(entry, files)))
    if (ticket !== revision) return
    const options = { ...parameters }
    if (sourceReference) {
      options.sourceReference = sourceReference
      parameters.referenceUnitScale = options.referenceUnitScale = $('reference-scale').valueAsNumber
    }
    if ($('contact-foot').value) {
      if (input.json.animations?.length !== 1 || parameters.inputKind === 'pose') throw new Error('锁脚需要单个动作片段')
      const footContacts = [{ foot: $('contact-foot').value, start: $('contact-start').valueAsNumber, end: $('contact-end').valueAsNumber }]
      options.footContacts = footContacts
      parameters.footContacts = JSON.stringify(footContacts)
    }
    const result = await prepareImport(input, destination, options)
    if (ticket !== revision) { discard(result, new Set()); return }
    session = result
    const fingerprintBytes = file => /\.glb$/i.test(file.entryPath) && file.files.length === 1
      ? file.files[0].bytes : encodeGlb(file)
    archive = { files: input.files, entryPath: input.entryPath, parameters, target: fingerprintBytes(destination),
      ...(sourceReference && { reference: fingerprintBytes(sourceReference) }) }
    const first = result.items.find(item => !item.error) ?? result.items[0]
    if (first) await choose(first)
    else status('没有转换结果。')
  } catch (error) {
    if (ticket === revision) status(error.message)
  } finally {
    if (ticket === revision) { preparing = false; updateActions() }
  }
}
for (const id of ['scale', 'fps', 'motion', 'reference-scale', 'input-kind', 'contact-foot', 'contact-start', 'contact-end']) $(id).oninput = invalidate
$('cancel').onclick = () => {
  session.cancel(selected.id)
  cancelled.add(selected.id)
  confirmed.delete(selected.id)
  clearView()
  $('empty').textContent = '此项已取消'
  drawItems()
  updateActions()
  status('此项已取消。')
}
$('confirm').onclick = async () => {
  const ticket = selection
  const item = selected
  $('confirm').disabled = true
  try {
    const entries = await conversionArchive({ ...archive, item, output: session.confirm(item.id) })
    if (ticket !== selection) return
    confirmed.set(item.id, new Blob([zipSync(entries)], { type: 'application/zip' }))
    drawItems()
    status('此项已确认，可下载 ZIP。')
  } catch (error) { if (ticket === selection) status(error.message) }
  finally { if (ticket === selection) updateActions() }
}
$('download').onclick = () => {
  const url = URL.createObjectURL(confirmed.get(selected.id))
  const link = document.createElement('a')
  link.href = url
  link.download = (selected.name.replace(/[\\/:*?"<>|]/g, '_') || selected.id) + '.zip'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function seek(frame) { viewer.seek(frame / $('fps').valueAsNumber) }
$('previous').onclick = () => seek(currentFrame - 1)
$('next').onclick = () => seek(currentFrame + 1)
$('timeline').oninput = () => seek($('timeline').valueAsNumber)
$('play').onclick = viewer.toggle
$('loop').onchange = () => viewer.setLoop($('loop').checked)
$('bone').onchange = syncAngles
for (const [axis, name] of ['X', 'Y', 'Z'].entries()) {
  const label = document.createElement('label')
  label.textContent = name + '（°）'
  const input = document.createElement('input')
  input.type = 'number'
  input.step = 'any'
  input.oninput = () => {
    if (!Number.isFinite(input.valueAsNumber)) return
    const bone = $('bone').selectedIndex
    const value = angles.get(bone) ?? [0, 0, 0]
    value[axis] = input.valueAsNumber
    angles.set(bone, value)
    viewer.pose(bone, value)
  }
  label.append(input)
  $('angles').append(label)
}
$('restore').onclick = () => {
  for (const bone of angles.keys()) viewer.pose(bone, [0, 0, 0])
  angles.clear()
  syncAngles()
}
