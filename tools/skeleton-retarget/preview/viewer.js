import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

function dispose(root) {
  const resources = new Set()
  root.traverse(object => {
    if (object.geometry) resources.add(object.geometry)
    if (object.skeleton) resources.add(object.skeleton)
    for (const material of [object.material].flat().filter(Boolean)) {
      resources.add(material)
      for (const texture of Object.values(material).filter(value => value?.isTexture)) resources.add(texture)
    }
  })
  for (const resource of resources) {
    resource.source?.data?.close?.()
    resource.dispose()
  }
}

export function createViewer(canvas, onTime) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x212a32)
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000)
  const controls = new OrbitControls(camera, canvas)
  const light = new THREE.DirectionalLight(0xfff4df, 2.3)
  light.position.set(3, 6, 5)
  scene.add(light, new THREE.HemisphereLight(0xffffff, 0xb4c6d3, 2.0))
  let root, mixer, action, helper, bones = [], original = [], generation = 0
  let time = 0, duration = 0, playing = false, loop = true, previous = 0, dirty = true
  const resize = new ResizeObserver(() => {
    const { width, height } = canvas.getBoundingClientRect()
    renderer.setSize(Math.max(1, width), Math.max(1, height), false)
    camera.aspect = width / Math.max(1, height)
    camera.updateProjectionMatrix()
    if (root) fit()
    dirty = true
  })
  resize.observe(canvas)
  controls.addEventListener('change', () => { dirty = true })

  function fit() {
    const bounds = new THREE.Box3().setFromObject(root)
    if (bounds.isEmpty()) root.traverse(object => bounds.expandByPoint(object.getWorldPosition(new THREE.Vector3())))
    const sphere = bounds.getBoundingSphere(new THREE.Sphere())
    const radius = Math.max(sphere.radius, 0.05)
    const distance = 1.08 * radius / Math.sin(Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect)))
    controls.target.copy(sphere.center)
    camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(0.32, 0.12, 1).normalize(), distance)
    camera.near = radius / 1000
    camera.far = distance + radius * 100
    controls.maxDistance = radius * 70
    controls.minDistance = radius * 0.05
    camera.updateProjectionMatrix()
    controls.update()
    dirty = true
  }
  function refresh() {
    if (action) {
      action.time = time
      mixer.update(0)
    }
    onTime({ time, duration, playing })
    dirty = true
  }
  renderer.setAnimationLoop(now => {
    if (playing) {
      time += Math.max(0, now - previous) / 1000
      if (time >= duration) {
        if (loop) time %= duration
        else { time = duration; playing = false }
      }
      refresh()
    }
    previous = now
    if (dirty) renderer.render(scene, camera)
    dirty = false
  })
  function clear() {
    generation++
    if (root) {
      mixer?.stopAllAction()
      mixer?.uncacheRoot(root)
      scene.remove(root)
      dispose(root)
    }
    if (helper) {
      scene.remove(helper)
      helper.dispose()
    }
    root = mixer = action = helper = undefined
    bones = []
    original = []
    playing = false
    time = duration = 0
    refresh()
  }
  async function show(bytes, kind) {
    clear()
    const ticket = generation
    const manager = new THREE.LoadingManager()
    let resourceError = false
    manager.onError = () => { resourceError = true }
    const gltf = await new GLTFLoader(manager).parseAsync(bytes.slice().buffer, '')
    if (ticket !== generation) { dispose(gltf.scene); return }
    if (resourceError) {
      dispose(gltf.scene)
      throw new Error('模型引用的资源加载失败，请检查图片和缓冲区。')
    }
    root = gltf.scene
    scene.add(root)
    root.updateMatrixWorld(true)
    let meshes = 0
    root.traverse(object => {
      if (object.isMesh) meshes++
      if (object.isBone) bones.push(object)
    })
    if (!meshes) {
      helper = new THREE.SkeletonHelper(root)
      scene.add(helper)
    }
    original = bones.map(bone => bone.quaternion.clone())
    if (kind !== 'model' && gltf.animations.length) {
      const clip = gltf.animations[0]
      mixer = new THREE.AnimationMixer(root)
      action = mixer.clipAction(clip)
      action.setLoop(THREE.LoopOnce, 1)
      action.clampWhenFinished = true
      action.play()
      action.paused = true
      if (kind === 'animation') duration = clip.duration
    }
    refresh()
    fit()
    if (renderer.getContext().isContextLost()) throw new Error('WebGL 渲染上下文已丢失')
    renderer.render(scene, camera)
    return bones.map((bone, index) => bone.name || `关节 ${index + 1}`)
  }
  return {
    show, clear,
    seek(value) { playing = false; time = Math.max(0, Math.min(duration, value)); refresh() },
    toggle() {
      if (!duration) return
      if (!playing && time >= duration) time = 0
      playing = !playing
      previous = performance.now()
      refresh()
    },
    setLoop(value) { loop = value },
    pose(index, angles) {
      const rotation = new THREE.Euler(...angles.map(THREE.MathUtils.degToRad))
      bones[index].quaternion.copy(original[index]).multiply(new THREE.Quaternion().setFromEuler(rotation))
      dirty = true
    },
  }
}
