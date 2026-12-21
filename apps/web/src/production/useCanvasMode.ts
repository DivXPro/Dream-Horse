import { useEffect, useState } from 'react'
import { SelectionMode } from '@xyflow/react'

type CanvasMode = 'select' | 'pan'

export type CanvasModeControl = {
  mode: CanvasMode
  setMode(mode: CanvasMode): void
}

export function useCanvasMode(enabled: boolean) {
  const [selected, setMode] = useState<CanvasMode>('select')
  const [spacePressed, setSpacePressed] = useState(false)
  const mode = spacePressed ? 'pan' : selected
  const panning = enabled && mode === 'pan'

  useEffect(() => {
    if (!enabled) return
    const release = () => setSpacePressed(false)
    const keyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') release()
    }
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (event.code !== 'Space' && event.code !== 'KeyV' && event.code !== 'KeyH') return
      if (event.target instanceof Element && event.target.closest(
        'input, textarea, select, [contenteditable], [role="textbox"], [role="dialog"], [role="menu"], [role="listbox"], [role="alertdialog"]',
      )) return
      if (event.code === 'Space' && event.target instanceof Element &&
        event.target.closest('button, [role="button"], [role="switch"], a, video, audio')) return
      event.preventDefault()
      if (event.repeat) return
      if (event.code === 'Space') setSpacePressed(true)
      else setMode(event.code === 'KeyH' ? 'pan' : 'select')
    }
    window.addEventListener('keydown', keyDown)
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', release)
    return () => {
      release()
      window.removeEventListener('keydown', keyDown)
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('blur', release)
    }
  }, [enabled])

  return {
    control: { mode, setMode },
    flowProps: {
      'data-canvas-mode': panning ? 'pan' : 'select',
      selectionOnDrag: enabled && !panning,
      selectionMode: SelectionMode.Partial,
      selectionKeyCode: enabled && !panning ? 'Shift' : null,
      panOnDrag: enabled && (panning ? [0, 1] : [1]),
      panActivationKeyCode: null,
      panOnScroll: enabled,
      zoomOnPinch: enabled,
      zoomOnScroll: enabled,
      nodesConnectable: enabled && !panning,
      nodesDraggable: enabled && !panning,
    },
  }
}
