import { useEffect, useRef } from 'react'
import { useReactFlow, useViewport, ViewportPortal } from '@xyflow/react'

export function InpaintBackdrop({ nodeId, onClose }: { nodeId: string; onClose(): void }) {
  const { x, y, zoom } = useViewport()
  const flow = useReactFlow()
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    let secondFrame = 0
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        void flow.fitView({ nodes: [{ id: nodeId }], padding: 0.28, maxZoom: 1, duration: 180 })
      })
    })
    return () => {
      window.cancelAnimationFrame(firstFrame)
      window.cancelAnimationFrame(secondFrame)
    }
  }, [nodeId, flow])

  useEffect(() => {
    const hasImagePicker = () => document.querySelector('[data-dl-reference-picker], [data-dl-image-source-menu][data-open]')
    const onOutsideInteraction = (event: MouseEvent) => {
      if (hasImagePicker()) return
      const target = event.target
      if (target instanceof Element && target.closest('.react-flow__node')?.getAttribute('data-id') === nodeId) return
      event.preventDefault()
      event.stopPropagation()
      if (event.type === 'click') close.current()
    }
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || hasImagePicker()) return
      event.preventDefault()
      event.stopPropagation()
      close.current()
    }
    window.addEventListener('click', onOutsideInteraction, true)
    window.addEventListener('pointerdown', onOutsideInteraction, true)
    window.addEventListener('contextmenu', onOutsideInteraction, true)
    window.addEventListener('keydown', onEscape, true)
    return () => {
      window.removeEventListener('click', onOutsideInteraction, true)
      window.removeEventListener('pointerdown', onOutsideInteraction, true)
      window.removeEventListener('contextmenu', onOutsideInteraction, true)
      window.removeEventListener('keydown', onEscape, true)
    }
  }, [nodeId])

  return (
    <ViewportPortal>
      <div
        aria-hidden="true"
        data-testid="production-inpaint-backdrop"
        className="nodrag nopan pointer-events-auto absolute inset-0 z-[1500] origin-top-left cursor-default bg-black/55"
        style={{ transform: `translate(${-x / zoom}px, ${-y / zoom}px) scale(${1 / zoom})` }}
      />
    </ViewportPortal>
  )
}
