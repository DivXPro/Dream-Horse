import { useEffect, useRef, useState } from 'react'
import type { PropId } from '@dreamloom/script-core'
import { registerScriptComponents } from '@dreamloom/script-react'
import type { CreatePropArgs } from '@dreamloom/script-react'
import { useAppRuntime } from '../runtime.js'
import { EntityEditDrawer } from './EntityEditDrawer.js'

/** Bridge-owned flow: the editor's pending create (no view flow — the tag
 *  hover card owns viewing/editing via the `propCard` registry slot). */
type PendingFlow = { args: CreatePropArgs; serial: number }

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
  const { dramaId } = useAppRuntime()
  return <DramaPropMentionBridge key={dramaId} />
}

function DramaPropMentionBridge() {
  const { entityStore } = useAppRuntime()
  const [flow, setFlow] = useState<PendingFlow | null>(null)
  // 每次开流递增,驱动抽屉 remount:newIdRef 在挂载时生成,常驻桥必须让
  // 连续两次「新建」拿到不同的实体 ID。
  const flowSerial = useRef(0)
  // Ref mirror: the registered callbacks and unmount cleanup must see the
  // latest flow without depending on render timing; cleared on unmount.
  const flowRef = useRef<PendingFlow | null>(null)
  useEffect(() => {
    const createProp = (args: CreatePropArgs) => {
      const next = { args, serial: ++flowSerial.current }
      flowRef.current = next
      setFlow(next)
    }
    const unregister = registerScriptComponents({ propActions: { createProp } })
    return () => {
      unregister()
      // Unmount / drama switch: drop the pending flow so its收尾 cannot run
      // late against a replaced runtime.
      flowRef.current = null
    }
  }, [])

  if (flow === null) return null

  /** 取消/关闭:只收尾一次,由编辑器回调恢复焦点。 */
  const closeFlow = () => {
    if (flowRef.current !== flow) return
    flowRef.current = null
    setFlow(null)
    flow.args.onClose()
  }

  /** 保存:取最新实体确认存在后交回实际 ID(由回调完成插入并恢复焦点)。 */
  const handleSaved = (entityId: string) => {
    if (flowRef.current !== flow) return
    flowRef.current = null
    setFlow(null)
    const prop = entityStore.getProp(entityId as PropId)
    if (prop !== undefined) flow.args.onCreated({ id: prop.id, name: prop.name })
    else flow.args.onClose()
  }

  return (
    <EntityEditDrawer
      kind="prop"
      key={flow.serial}
      isNew
      initialName={flow.args.name}
      open
      onOpenChange={(open) => {
        if (!open) closeFlow()
      }}
      onSaved={handleSaved}
    />
  )
}
