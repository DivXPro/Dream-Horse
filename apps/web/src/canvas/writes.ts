import { createContext, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { getI18n } from '@/i18n'
import { useAppRuntime } from '../runtime.js'
import { guardDesktopStageNavigation } from '../stage/desktopNavigation.js'

type TrackWrite = (operation: Promise<void>) => Promise<void>
export const CanvasWrites = createContext<TrackWrite>((operation) => operation)

export function useCanvasWrites(editing: boolean) {
  const { persistence } = useAppRuntime()
  const saveEditor = useRef<() => Promise<boolean>>(null)
  const pending = useRef(new Set<Promise<void>>())
  const [writing, setWriting] = useState(false)
  const track = useCallback<TrackWrite>(async (operation) => {
    pending.current.add(operation)
    setWriting(true)
    try {
      await operation
    } finally {
      pending.current.delete(operation)
      if (!pending.current.size) setWriting(false)
    }
  }, [])

  useLayoutEffect(() => {
    if (!writing && !editing) return
    return guardDesktopStageNavigation(async () => {
      if (saveEditor.current && !await saveEditor.current()) throw new Error('Image edit pending')
      while (pending.current.size) await Promise.allSettled(pending.current)
      await persistence.flush()
      if (persistence.getStatus().state === 'error') {
        toast.error(getI18n().t('canvas.saveFailed'))
        throw new Error('Canvas sync pending')
      }
    })
  }, [writing, editing, persistence])
  return { track, saveEditor }
}
