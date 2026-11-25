import { useCallback } from 'react'
import type { SetId, SetImageKind } from '@dreamloom/script-core'
import { useAppRuntime } from '../runtime.js'

export function useSetImageUpload() {
  const { assetStore, entityStore } = useAppRuntime()
  return useCallback(async (id: SetId, kind: SetImageKind, file: File) => {
    const { assetId } = await assetStore.upload(file, 'set_image')
    await entityStore.replaceSetImage(id, kind, assetId)
  }, [assetStore, entityStore])
}
