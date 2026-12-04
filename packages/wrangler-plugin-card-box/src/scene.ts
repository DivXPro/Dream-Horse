import type { PluginRuntimeMap } from '@dreamloom/wrangler-plugin-sdk'
import backUrl from './textures/back.webp'
import fasciaUrl from './textures/fascia.webp'
import lidUrl from './textures/lid.webp'
import velvetUrl from './textures/velvet.webp'
import sunUrl from './textures/sun.webp'
import moonUrl from './textures/moon.webp'
import starUrl from './textures/star.webp'
import towerUrl from './textures/tower.webp'
import wheelUrl from './textures/wheel.webp'
import worldUrl from './textures/world.webp'

type Three = PluginRuntimeMap['three']
type Geometry = InstanceType<Three['ExtrudeGeometry' | 'ShapeGeometry' | 'PlaneGeometry' | 'CylinderGeometry' | 'SphereGeometry']>
type Material = InstanceType<Three['Material']>
type Vector = InstanceType<Three['Vector3']>
type Object3D = InstanceType<Three['Object3D']>

export const cardFaces = [
  { id: 'sun', name: '太阳', url: sunUrl },
  { id: 'moon', name: '月亮', url: moonUrl },
  { id: 'star', name: '星星', url: starUrl },
  { id: 'tower', name: '高塔', url: towerUrl },
  { id: 'wheel', name: '命运之轮', url: wheelUrl },
  { id: 'world', name: '世界', url: worldUrl },
] as const
const boxWidth = 9.3
const boxDepth = 2.24
const lidTravel = 4.72
const cardWidth = 1.08
const cardHeight = 1.62
const deckHeight = .22
const deckStartX = -4.03
const deckStepX = .715

function rounded(three: Three, width: number, height: number, radius: number) {
  const left = -width / 2
  const right = width / 2
  const bottom = -height / 2
  const top = height / 2
  const shape = new three.Shape()
  shape.moveTo(left + radius, bottom)
  shape.lineTo(right - radius, bottom)
  shape.quadraticCurveTo(right, bottom, right, bottom + radius)
  shape.lineTo(right, top - radius)
  shape.quadraticCurveTo(right, top, right - radius, top)
  shape.lineTo(left + radius, top)
  shape.quadraticCurveTo(left, top, left, top - radius)
  shape.lineTo(left, bottom + radius)
  shape.quadraticCurveTo(left, bottom, left + radius, bottom)
  return shape
}

const easeOut = (value: number) => 1 - (1 - value) ** 3
const easeInOut = (value: number) => value < .5 ? 4 * value ** 3 : 1 - (-2 * value + 2) ** 3 / 2

export function createCardBoxScene(
  three: Three, canvas: HTMLCanvasElement, cardImages: readonly (string | undefined)[], onTexture: () => void,
  drawOutcomes?: readonly string[],
) {
  const renderer = new three.WebGLRenderer({ canvas, alpha: true, antialias: true })
  renderer.outputColorSpace = three.SRGBColorSpace
  const scene = new three.Scene()
  const camera = new three.PerspectiveCamera(30, 1, .1, 80)
  camera.position.z = 20
  camera.updateMatrixWorld()
  const box = new three.Group()
  box.rotation.set(-.62, -.10, .245, 'ZYX')
  scene.add(box, new three.HemisphereLight(0xffead0, 0x966a57, 2.1))
  const key = new three.DirectionalLight(0xffdeb0, 2.7)
  key.position.set(-4, 6, 9)
  const fill = new three.DirectionalLight(0xffd7a0, 1.55)
  fill.position.set(3, -4, 4)
  scene.add(key, fill)

  const materials = new Set<Material>()
  const geometries = new Set<Geometry>()
  const textures = new Set<InstanceType<Three['Texture']>>()
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  const loader = new three.TextureLoader()
  const gold = new three.MeshStandardMaterial({ color: 0xc38838, metalness: .43, roughness: .38 })
  const brass = new three.MeshStandardMaterial({ color: 0xffcb69, metalness: .48, roughness: .22 })
  const leather = new three.MeshStandardMaterial({ color: 0x522d14, metalness: .16, roughness: .46 })
  const lining = new three.MeshStandardMaterial({ color: 0x42101a, roughness: 1 })
  let disposed = false

  function fitCardTexture(result: InstanceType<Three['Texture']>) {
    const image = result.image as HTMLImageElement
    const sourceAspect = image.naturalWidth / image.naturalHeight
    const targetAspect = cardWidth / cardHeight
    const repeatX = Math.min(1, targetAspect / sourceAspect)
    const repeatY = Math.min(1, sourceAspect / targetAspect)
    result.repeat.set(repeatX, repeatY)
    result.offset.set((1 - repeatX) / 2, (1 - repeatY) / 2)
  }

  function texture(url: string, onLoad: (map: InstanceType<Three['Texture']>) => void = onTexture) {
    const result = loader.load(url, (map) => {
      if (!disposed) onLoad(map)
    })
    result.colorSpace = three.SRGBColorSpace
    result.anisotropy = anisotropy
    textures.add(result)
    return result
  }

  function photo(url: string, color = 0xffffff) {
    return new three.MeshBasicMaterial({ map: texture(url), color, transparent: true, alphaTest: .15 })
  }

  function resolveImage(address: string | undefined) {
    if (!address) return undefined
    try {
      const url = new URL(address, canvas.ownerDocument.baseURI)
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.href
    } catch {
      return undefined
    }
  }

  function mesh(parent: Object3D, geometry: Geometry, material: Material) {
    const object = new three.Mesh(geometry, material)
    parent.add(object)
    materials.add(material)
    geometries.add(geometry)
    return object
  }

  function slab(parent: Object3D, shape: InstanceType<Three['Shape']>, depth: number, z: number, bevel: number, material: Material) {
    const object = mesh(parent, new three.ExtrudeGeometry(shape, {
      depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel,
      bevelSegments: 3, curveSegments: 10,
    }), material)
    object.position.z = z
    return object
  }

  function ring(width: number, height: number, inset: number, radius: number) {
    const shape = rounded(three, width, height, radius)
    shape.holes.push(rounded(three, width - inset * 2, height - inset * 2, radius * .72))
    return shape
  }

  function panel(parent: Object3D, width: number, height: number, radius: number, z: number, material: Material) {
    const geometry = new three.ShapeGeometry(rounded(three, width, height, radius), 12)
    const positions = geometry.getAttribute('position')
    const uv = geometry.getAttribute('uv')
    for (let vertex = 0; vertex < positions.count; vertex++) {
      uv.setXY(vertex, positions.getX(vertex) / width + .5, positions.getY(vertex) / height + .5)
    }
    const object = mesh(parent, geometry, material)
    object.position.z = z
    return object
  }

  slab(box, rounded(three, boxWidth, boxDepth, .31), .23, -.22, .048, gold)
  slab(box, ring(boxWidth, boxDepth, .20, .31), .39, .015, .048, gold)
  slab(box, ring(9.32, 2.27, .14, .30), .038, .422, .023, brass)
  slab(box, ring(9.02, 1.92, .10, .25), .18, .05, .04, lining)
  panel(box, 8.83, 1.75, .17, .083, photo(velvetUrl, 0x974c59))
  const fascia = mesh(box, new three.PlaneGeometry(8.85, .40), photo(fasciaUrl, 0xe2b57b))
  fascia.rotation.x = Math.PI / 2
  fascia.position.set(0, -boxDepth / 2 - .052, .105)

  const lid = new three.Group()
  box.add(lid)
  slab(lid, rounded(three, 9.23, 2.15, .28), .105, .485, .04, gold)
  slab(lid, ring(9.24, 2.16, .095, .28), .028, .609, .021, brass)
  panel(lid, 9.10, 2.02, .23, .632, photo(lidUrl))
  const knobStem = mesh(lid, new three.CylinderGeometry(.12, .17, .28, 20), gold)
  knobStem.rotation.z = Math.PI / 2
  knobStem.position.set(4.64, 0, .61)
  const knob = mesh(lid, new three.SphereGeometry(.19, 20, 14), brass)
  knob.position.set(4.86, 0, .61)

  const cardBack = photo(backUrl)
  const border = new three.MeshBasicMaterial({ color: 0xffd681, transparent: true, opacity: .25, depthWrite: false })
  const edgeLight = new three.MeshBasicMaterial({ color: 0xffe0a1 })
  const deckFaces = drawOutcomes?.map((id, index) =>
    cardFaces.find((face) => face.id === id) ?? cardFaces[index % cardFaces.length]!,
  ) ?? cardFaces
  const travel = lidTravel + Math.max(0, deckFaces.length - cardFaces.length) * deckStepX

  function loadFaceImage(material: InstanceType<Three['MeshBasicMaterial']>, image: string) {
    texture(image, (map) => {
      fitCardTexture(map)
      material.map = map
      onTexture()
    })
  }

  const faceMaterials = deckFaces.map(({ url }, index) => {
    const material = photo(url)
    const image = resolveImage(cardImages[index])
    if (image) loadFaceImage(material, image)
    return material
  })
  const cards = faceMaterials.map((material, index) => {
    const object = new three.Group()
    const deckOffset = drawOutcomes ? Math.max(0, cardFaces.length - deckFaces.length) * deckStepX / 2 : 0
    const home = new three.Vector3(deckStartX + deckOffset + index * deckStepX, 0, deckHeight + index * .002)
    const angle = [-.075, -.04, .025, -.035, .038, .012][index] ?? 0
    box.add(object)
    slab(object, rounded(three, cardWidth, cardHeight, .07), .038, -.019, .009, leather)
    panel(object, cardWidth, cardHeight, .067, .029, cardBack)
    const front = panel(object, cardWidth, cardHeight, .067, -.03, material)
    front.rotation.y = Math.PI
    const glow = slab(object, ring(cardWidth + .14, cardHeight + .14, .056, .10), .001, .04, 0, border)
    const trim = slab(object, ring(cardWidth + .045, cardHeight + .045, .023, .085), .002, .043, 0, edgeLight)
    object.position.copy(home)
    object.rotation.z = angle
    return { object, home, angle, front, glow, trim }
  })

  let width = 1
  let height = 1
  let pixelRatio = 0
  let openness = 0
  let movingCard: (typeof cards)[number] | undefined
  const ray = new three.Raycaster()
  const pointer = new three.Vector2()
  const boardPlane = new three.Plane()
  const dragPlane = new three.Plane(new three.Vector3(0, 0, 1))
  const normal = new three.Vector3()
  const hit = new three.Vector3()
  const revealCenter = new three.Vector3(0, 0, 3)
  const upright = new three.Quaternion()
  const flipAxis = new three.Vector3(0, 1, 0)
  const projected = new three.Vector3()

  function setOpen(progress: number) {
    openness = progress
    const horizontalSpan = camera.position.z * 2 * Math.tan(three.MathUtils.degToRad(camera.fov / 2)) * camera.aspect
    const span = boxWidth + .62 + travel * progress
    const scale = Math.min(horizontalSpan * .89 / span, 1.45)
    box.scale.setScalar(scale)
    box.position.set(-travel * progress * scale * .485, -travel * progress * scale * .12, 0)
    lid.position.x = progress * travel
    box.updateMatrixWorld(true)
  }

  function resize(nextWidth: number, nextHeight: number, ratio: number) {
    if (width === nextWidth && height === nextHeight && pixelRatio === ratio) return
    width = nextWidth
    height = nextHeight
    pixelRatio = ratio
    renderer.setPixelRatio(pixelRatio)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    setOpen(openness)
  }

  function render() {
    renderer.render(scene, camera)
  }

  function project(object: Object3D, x: number, y: number) {
    projected.set(x, y, .035).applyMatrix4(object.matrixWorld).project(camera)
    return { x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2 }
  }

  function rect(object: Object3D, halfWidth: number, halfHeight: number) {
    object.updateWorldMatrix(true, false)
    const corners = [
      project(object, -halfWidth, -halfHeight), project(object, halfWidth, -halfHeight),
      project(object, -halfWidth, halfHeight), project(object, halfWidth, halfHeight),
    ]
    const xs = corners.map(({ x }) => x)
    const ys = corners.map(({ y }) => y)
    const left = Math.min(...xs)
    const top = Math.min(...ys)
    return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top }
  }

  function rayAt(x: number, y: number) {
    pointer.set(x / width * 2 - 1, 1 - y / height * 2)
    ray.setFromCamera(pointer, camera)
    return ray.ray
  }

  function outsideBox(x: number, y: number) {
    normal.set(0, 0, 1).transformDirection(box.matrixWorld)
    hit.set(0, 0, deckHeight).applyMatrix4(box.matrixWorld)
    boardPlane.setFromNormalAndCoplanarPoint(normal, hit)
    if (!rayAt(x, y).intersectPlane(boardPlane, hit)) return true
    box.worldToLocal(hit)
    return Math.abs(hit.x) > boxWidth / 2 || Math.abs(hit.y) > boxDepth / 2
  }

  function select(index: number | undefined) {
    for (const [cardIndex, { trim, glow }] of cards.entries()) {
      trim.visible = glow.visible = cardIndex === index
    }
  }

  function setCardCount(count: number) {
    for (const [index, card] of cards.entries()) card.object.visible = index < count
  }

  function take(index: number) {
    const card = cards[index]
    if (!card) return
    movingCard = card
    scene.attach(card.object)
    card.object.position.z += .20
    dragPlane.constant = -card.object.position.z
    return card
  }

  function beginDrag(index: number, x: number, y: number) {
    const card = take(index)
    if (card && rayAt(x, y).intersectPlane(dragPlane, hit)) return card.object.position.clone().sub(hit)
    return new three.Vector3()
  }

  function drag(x: number, y: number, offset: Vector) {
    if (movingCard && rayAt(x, y).intersectPlane(dragPlane, hit)) movingCard.object.position.copy(hit).add(offset)
  }

  function returnCard() {
    const card = movingCard
    if (!card) return () => {}
    box.attach(card.object)
    const from = card.object.position.clone()
    const rotation = card.object.quaternion.clone()
    const homeRotation = new three.Quaternion().setFromAxisAngle(new three.Vector3(0, 0, 1), card.angle)
    movingCard = undefined
    return (progress: number) => {
      card.object.position.lerpVectors(from, card.home, easeOut(progress))
      card.object.quaternion.slerpQuaternions(rotation, homeRotation, easeOut(progress))
      card.object.scale.setScalar(1)
    }
  }

  function reveal(index: number, faceIndex: number) {
    const card = movingCard ?? take(index)
    if (!card) return () => {}
    card.front.material = faceMaterials[faceIndex]!
    const from = card.object.position.clone()
    const rotation = card.object.quaternion.clone()
    const startScale = card.object.scale.x
    const targetScale = Math.min(3.95, camera.aspect * 4.8)
    select(undefined)
    return (progress: number) => {
      const travel = Math.min(1, progress / .55)
      card.object.position.lerpVectors(from, revealCenter, easeOut(travel))
      card.object.position.y += Math.sin(travel * Math.PI) * .42
      card.object.scale.setScalar(three.MathUtils.lerp(startScale, targetScale, easeOut(travel)))
      const flip = Math.max(0, (progress - .55) / .45)
      if (flip > 0) card.object.quaternion.setFromAxisAngle(flipAxis, easeInOut(flip) * Math.PI)
      else card.object.quaternion.slerpQuaternions(rotation, upright, easeOut(travel))
    }
  }

  select(undefined)
  return {
    resize, render, setOpen, setCardCount, select, beginDrag, drag, outsideBox, returnCard, reveal,
    cardRect: (index: number) => rect(cards[index]!.object, cardWidth / 2, cardHeight / 2),
    setCardImage(index: number, url: string) {
      const material = faceMaterials[index]
      if (!disposed && material && url.trim()) loadFaceImage(material, url)
    },
    dispose() {
      disposed = true
      for (const geometry of geometries) geometry.dispose()
      for (const material of materials) material.dispose()
      for (const map of textures) map.dispose()
      renderer.dispose()
    },
  }
}
