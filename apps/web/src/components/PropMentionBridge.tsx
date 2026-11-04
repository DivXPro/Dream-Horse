import { useEffect, useRef, useState } from 'react'
import type { PropId } from '@dreamloom/script-core'
import { registerScriptComponents } from '@dreamloom/script-react'
import type { CreatePropArgs } from '@dreamloom/script-react'
import { useAppRuntime } from '../runtime.js'
import { EntityEditDrawer } from './EntityEditDrawer.js'

/** Bridge-owned flow: the editor's pending create (no view flow — the tag
 *  hover card owns viewing/editing via the `propCard` registry slot). */
type PendingFlow = { args: CreatePropArgs }

/**
 * Host bridge for prop mentions (剧本/剧本分镜/制片分镜共用): registers
 * `propActions.createProp` against the shared script-react registry and
 * renders the single prop EntityEditDrawer for the pending create flow.
 *
 * The creation callbacks own mention insertion and editor focus restore; the
 * bridge only opens/closes the drawer and fires exactly one of
 * `onCreated` / `onClose` per flow. Unmount (drama switch) unregisters the
 * action and drops the pending flow so nothing writes into an old drama.
 */
export function PropMentionBridge() {
  const { entityStore } = useAppRuntime()
  const [flow, setFlow] = useState<PendingFlow | null>(null)
  // 每次开流递增,驱动抽屉 remount:newIdRef 在挂载时生成,常驻桥必须让
  // 连续两次「新建」拿到不同的实体 ID。
  const [flowSerial, setFlowSerial] = useState(0)
  // Ref mirror: the registered callbacks and unmount cleanup must see the
  // latest flow without depending on render timing; cleared on unmount.
  const flowRef = useRef<PendingFlow | null>(null)
  const entityStoreRef = useRef(entityStore)
  entityStoreRef.current = entityStore

  useEffect(() => {
    const createProp = (args: CreatePropArgs) => {
      flowRef.current = { args }
      setFlowSerial((serial) => serial + 1)
      setFlow({ args })
    }
    const unregister = registerScriptComponents({ propActions: { createProp } })
    return () => {
      unregister()
      // Unmount / drama switch: drop the pending flow so its收尾 cannot run
      // late against a replaced runtime.
      flowRef.current = null
    }
  }, [])

  /** 取消/关闭:只收尾一次,由编辑器回调恢复焦点。 */
  const closeFlow = () => {
    const pending = flowRef.current
    flowRef.current = null
    setFlow(null)
    pending?.args.onClose()
  }

  /** 保存:取最新实体确认存在后交回实际 ID(由回调完成插入并恢复焦点)。 */
  const handleSaved = (entityId: string) => {
    const pending = flowRef.current
    flowRef.current = null
    setFlow(null)
    const prop = entityStoreRef.current.getProp(entityId as PropId)
    if (prop !== undefined) pending?.args.onCreated({ id: prop.id, name: prop.name })
    else pending?.args.onClose()
  }

  return (
    <EntityEditDrawer
      kind="prop"
      key={flow === null ? 'idle' : `create-${flowSerial}`}
      isNew={flow !== null}
      {...(flow !== null ? { initialName: flow.args.name } : {})}
      open={flow !== null}
      onOpenChange={(open) => {
        if (!open) closeFlow()
      }}
      {...(flow !== null ? { onSaved: handleSaved } : {})}
    />
  )
}
