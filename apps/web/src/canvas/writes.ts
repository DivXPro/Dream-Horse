import { createContext, useCallback, useLayoutEffect, useRef } from 'react'
import { toast } from 'sonner'
import { getI18n } from '@/i18n'
import { useAppRuntime } from '../runtime.js'
import { guardDesktopStageNavigation } from '../stage/desktopNavigation.js'

type TrackWrite = (operation: Promise<void>) => Promise<void>
export const CanvasWrites = createContext<TrackWrite>((operation) => operation)

export function useCanvasWrites() {
  const { persistence } = useAppRuntime()
  const saveEditor = useRef<() => Promise<boolean>>(null)
  const pending = useRef(new Set<Promise<void>>())
  const track = useCallback<TrackWrite>(async (operation) => {
    pending.current.add(operation)
    try {
      await operation
    } finally {
      pending.current.delete(operation)
    }
  }, [])

  useLayoutEffect(() => {
    const commitField = () => {
      const active = document.activeElement
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) active.blur()
    }
    return guardDesktopStageNavigation(async () => {
      commitField()
      if (saveEditor.current && !await saveEditor.current()) throw new Error('Image edit pending')
      while (pending.current.size) await Promise.allSettled(pending.current)
      await persistence.flush()
      if (persistence.getStatus().state === 'error') {
        toast.error(getI18n().t('canvas.saveFailed'))
        throw new Error('Canvas sync pending')
      }
    }, () => {
      commitField()
      return !!saveEditor.current || pending.current.size > 0 || persistence.getStatus().state === 'error'
    })
  }, [persistence])
  return { track, saveEditor }
}
