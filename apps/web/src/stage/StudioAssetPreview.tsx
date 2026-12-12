import { useEffect, useRef, useState } from 'react'
import {
  AmbientLight, AnimationMixer, Box3, DirectionalLight, PerspectiveCamera, Scene,
  Sphere, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createGLTFLoader } from '@camera-sdk/assetLibrary/gltfLoader'
import { animationClipForModel } from '@camera-sdk/assetLibrary/animationClipForModel'
import { disposeObjectTree } from '@camera-sdk/assetLibrary/dispose'
import { mannequinUrl, previewBones } from './studioThumbnails.js'
import { applyPose } from '@camera-sdk/assetLibrary/pose'
import { useTranslation } from '@/i18n'
import { Button } from '@/components/ui/button'
import type { StageApiOptions } from './api.js'
import { blobUrl, type StudioAsset } from './studioAssets.js'

export default function StudioAssetPreview({ asset, options, onSave }: {
  asset: StudioAsset
  options: StageApiOptions
  onSave?: ((bytes: ArrayBuffer, speed: number) => void) | undefined
}) {
  const { t } = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [speed, setSpeed] = useState(1)
  const motion = useRef<ArrayBuffer | null>(null)
  const mixer = useRef<AnimationMixer | null>(null)
  const { baseUrl, dramaId, fetchFn = fetch } = options

  useEffect(() => {
    const element = canvas.current!
    const abort = new AbortController()
    const stage = new Scene()
    let renderer: WebGLRenderer | undefined
    let controls: OrbitControls | undefined
    let frame = 0
    const load = async (url: string) => {
      const response = await fetchFn(url, { signal: abort.signal })
      if (!response.ok) throw new Error('Asset unavailable')
      return response.arrayBuffer()
    }
    async function show() {
      const loader = createGLTFLoader()
      const bytes = asset.kind === 'pose' ? null : await load(blobUrl({ baseUrl, dramaId }, asset.blobId))
      const mannequin = mannequinUrl(asset.rig)
      const model = await loader.parseAsync(asset.kind === 'model' ? bytes! : await load(mannequin), '')
      if (abort.signal.aborted) return disposeObjectTree(model.scene)
      const root = model.scene
      stage.add(root)
      if (asset.kind === 'pose') {
        const bones = previewBones(asset, root)
        if (!bones || !applyPose(root, bones).applied) throw new Error('Incompatible pose')
      }
      if (asset.kind === 'animation') {
        const motionData = await loader.parseAsync(bytes!, '')
        const clip = animationClipForModel(motionData, root)
        disposeObjectTree(motionData.scene)
        if (abort.signal.aborted) return
        if (!clip?.tracks.some(track => root.getObjectByName(track.name.split('.')[0]!))) throw new Error('Incompatible rig')
        motion.current = bytes
        mixer.current = new AnimationMixer(root)
        mixer.current.clipAction(clip).play()
        mixer.current.update(0)
      }
      const bounds = new Box3().setFromObject(root).getBoundingSphere(new Sphere())
      const radius = bounds.radius || 1
      const camera = new PerspectiveCamera(38, element.clientWidth / element.clientHeight, radius / 100, radius * 100)
      camera.position.set(asset.kind === 'model' ? 0.75 : 0.25, asset.kind === 'model' ? 0.5 : 0.1, 1)
        .normalize().multiplyScalar(radius * 3.6 / Math.min(1, camera.aspect)).add(bounds.center)
      const key = new DirectionalLight(0xffffff, 2.1)
      key.position.set(3, 6, 4)
      stage.add(new AmbientLight(0xffffff, 1.6), key)
      renderer = new WebGLRenderer({ canvas: element, antialias: true, alpha: true })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      renderer.setSize(element.clientWidth, element.clientHeight, false)
      controls = new OrbitControls(camera, element)
      controls.target.copy(bounds.center)
      controls.update()
      let last = performance.now()
      function draw() {
        const now = performance.now()
        mixer.current?.update(Math.min((now - last) / 1000, 0.1))
        last = now
        renderer!.render(stage, camera)
        if (mixer.current) frame = requestAnimationFrame(draw)
      }
      if (!mixer.current) controls.addEventListener('change', draw)
      draw()
      setStatus('ready')
    }
    void show().catch(() => { if (!abort.signal.aborted) setStatus('error') })
    return () => {
      abort.abort()
      cancelAnimationFrame(frame)
      mixer.current?.stopAllAction()
      mixer.current = null
      controls?.dispose()
      disposeObjectTree(stage)
      renderer?.dispose()
      renderer?.forceContextLoss()
    }
  }, [asset, baseUrl, dramaId, fetchFn])

  return <>
    <div className="stage-card-studio relative overflow-hidden rounded-xl">
      <canvas ref={canvas} aria-label={asset.name} className="h-[min(46vh,24rem)] w-full cursor-grab touch-none active:cursor-grabbing" />
      {status !== 'ready' && <div className="absolute inset-0 grid place-items-center px-5 text-center text-sm" role="status">
        {t(status === 'error' ? 'stage.views.global.previewFailed' : 'common.loading')}
      </div>}
    </div>
    {asset.kind === 'animation' && status === 'ready' && (
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg bg-muted p-1">
          {[0, 0.5, 1, 1.5, 2].map(value => (
            <Button key={value} size="sm" variant={speed === value ? 'outline' : 'ghost'}
              aria-pressed={speed === value} onClick={() => {
                setSpeed(value)
                if (mixer.current) mixer.current.timeScale = value
              }}>{value ? value + '×' : t('stage.views.global.pause')}</Button>
          ))}
        </div>
        <Button className="ml-auto" disabled={!onSave || !speed || speed === 1}
          onClick={() => onSave?.(motion.current!, speed)}>{t('stage.views.global.saveCopy')}</Button>
      </div>
    )}
  </>
}
