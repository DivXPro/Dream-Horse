import type { PluginRuntimeMap } from '@dreamloom/wrangler-plugin-sdk'
import { callControls, displayHeight, displayWidth, type CallControl } from './display.js'

type Three = PluginRuntimeMap['three']
type Material = InstanceType<Three['Material']>

const screen = { width: 1.84, height: 3.94, radius: 0.21, depth: 0.133 }

function roundedRectangle(three: Three, width: number, height: number, radius: number) {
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

export function createHandset(three: Three, canvas: HTMLCanvasElement, display: HTMLCanvasElement) {
  const renderer = new three.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
  const scene = new three.Scene()
  const camera = new three.PerspectiveCamera(32, 1, 0.1, 30)
  const phone = new three.Group()
  camera.position.z = 8.25
  scene.add(phone, new three.HemisphereLight(0xc5e3ff, 0x433d45, 1.35))

  const keyLight = new three.DirectionalLight(0xd5ebff, 2.7)
  keyLight.position.set(-3.5, 6, 4)
  const rimLight = new three.DirectionalLight(0xffc99d, 2.3)
  rimLight.position.set(6, 1.5, 1)
  scene.add(keyLight, rimLight)

  const displayTexture = new three.CanvasTexture(display)
  displayTexture.colorSpace = three.SRGBColorSpace
  displayTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())
  const alloy = new three.MeshStandardMaterial({ color: 0x626870, metalness: 0.53, roughness: 0.31 })
  const polishedEdge = new three.MeshStandardMaterial({ color: 0x525c66, metalness: 0.48, roughness: 0.24 })
  const back = new three.MeshStandardMaterial({ color: 0x252a32, roughness: 0.38, metalness: 0.23 })
  const bezel = new three.MeshStandardMaterial({ color: 0x090c10, roughness: 0.25 })
  const cutout = new three.MeshBasicMaterial({ color: 0x080b0f })
  const oled = new three.MeshBasicMaterial({ map: displayTexture, toneMapped: false })

  function addLayer(width: number, height: number, radius: number, z: number, depth: number, bevel: number, material: Material) {
    const geometry = new three.ExtrudeGeometry(roundedRectangle(three, width, height, radius), {
      depth, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 10, steps: 1,
    })
    const mesh = new three.Mesh(geometry, material)
    mesh.position.z = z
    phone.add(mesh)
  }

  addLayer(1.94, 4.05, 0.24, -0.085, 0.156, 0.034, alloy)
  addLayer(1.91, 4.02, 0.23, -0.122, 0.027, 0.015, back)
  addLayer(1.96, 4.07, 0.25, 0.063, 0.031, 0.019, polishedEdge)
  addLayer(1.93, 4.04, 0.245, 0.094, 0.023, 0.012, bezel)

  const screenGeometry = new three.ShapeGeometry(roundedRectangle(three, screen.width, screen.height, screen.radius), 14)
  const positions = screenGeometry.getAttribute('position')
  const uv = screenGeometry.getAttribute('uv')
  for (let index = 0; index < positions.count; index++) {
    uv.setXY(index, positions.getX(index) / screen.width + 0.5, positions.getY(index) / screen.height + 0.5)
  }
  const screenMesh = new three.Mesh(screenGeometry, oled)
  screenMesh.position.z = screen.depth
  phone.add(screenMesh)

  for (const [side, y, length] of [[1, 0.75, 0.49], [-1, 0.91, 0.25], [-1, 0.5, 0.25]] as const) {
    const key = new three.Mesh(new three.BoxGeometry(0.046, length, 0.102), polishedEdge)
    key.position.set(side * 0.997, y, -0.003)
    phone.add(key)
  }
  const usbPort = new three.Mesh(new three.ShapeGeometry(roundedRectangle(three, 0.26, 0.075, 0.032)), cutout)
  usbPort.rotation.x = Math.PI / 2
  usbPort.position.set(0, -2.061, -0.006)
  phone.add(usbPort)

  let width = 0
  let height = 0
  let pixelRatio = 0
  const point = new three.Vector3()

  function project(x: number, y: number) {
    point.set((x / displayWidth - 0.5) * screen.width, (0.5 - y / displayHeight) * screen.height, screen.depth)
    point.applyMatrix4(phone.matrixWorld).project(camera)
    return { x: (point.x + 1) * width / 2, y: (1 - point.y) * height / 2 }
  }

  return {
    updateDisplay() {
      displayTexture.needsUpdate = true
    },
    render(nextWidth: number, nextHeight: number, nextRatio: number, seconds: number, reducedMotion: boolean, lowering = 0, connected = false) {
      if (renderer.getContext().isContextLost()) throw new Error('The 3D handset lost its WebGL context.')
      if (width !== nextWidth || height !== nextHeight || pixelRatio !== nextRatio) {
        width = nextWidth
        height = nextHeight
        pixelRatio = nextRatio
        renderer.setPixelRatio(pixelRatio)
        renderer.setSize(width, height, false)
        camera.aspect = width / height
        camera.updateProjectionMatrix()
      }

      const arrival = reducedMotion ? 1 : 1 - (1 - Math.min(seconds / 0.54, 1)) ** 3
      const ringPhase = (seconds - 0.54) % 1.48
      const vibration = !connected && !reducedMotion && ringPhase > 0 && ringPhase < 0.33
        ? Math.sin(ringPhase / 0.33 * Math.PI) * Math.sin(ringPhase * 66)
        : 0
      const descent = lowering ** 2
      phone.position.set(0.021 * vibration + 0.22 * descent, -0.48 * (1 - arrival) - 4.85 * descent, 0)
      phone.rotation.set(
        -0.04 - 0.13 * (1 - arrival) - 0.38 * descent,
        -0.13 - 0.46 * (1 - arrival) + 0.016 * vibration - 0.36 * descent,
        -0.02 - 0.078 * (1 - arrival) + 0.012 * vibration - 0.16 * descent,
      )
      renderer.render(scene, camera)
      canvas.dataset.animationTime = String(seconds)
    },
    projectControl(control: CallControl) {
      const { x, y, radius } = callControls[control]
      const center = project(x, y + 13)
      const right = project(x + radius, y)
      const left = project(x - radius, y)
      const bottom = project(x, y + 82)
      const top = project(x, y - radius)
      return {
        ...center,
        width: Math.max(36, Math.hypot(right.x - left.x, right.y - left.y) + 8),
        height: Math.max(44, Math.hypot(bottom.x - top.x, bottom.y - top.y)),
      }
    },
    projectDisplayRect({ x, y, width: rectWidth, height: rectHeight }: {
      x: number; y: number; width: number; height: number
    }) {
      const center = project(x + rectWidth / 2, y + rectHeight / 2)
      const left = project(x, y + rectHeight / 2)
      const right = project(x + rectWidth, y + rectHeight / 2)
      const top = project(x + rectWidth / 2, y)
      const bottom = project(x + rectWidth / 2, y + rectHeight)
      return {
        ...center,
        width: Math.hypot(right.x - left.x, right.y - left.y),
        height: Math.hypot(bottom.x - top.x, bottom.y - top.y),
      }
    },
    dispose() {
      for (const mesh of phone.children) {
        if (mesh instanceof three.Mesh) mesh.geometry.dispose()
      }
      for (const material of [alloy, polishedEdge, back, bezel, cutout, oled]) material.dispose()
      displayTexture.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
