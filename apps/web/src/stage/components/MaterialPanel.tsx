import { useEffect, useState } from 'react'
import { Diamond, X } from 'lucide-react'
import { toast } from 'sonner'
import type {
  CameraStudioApi,
  MaterialSlot,
  MaterialValues,
  WritableLibrarySource,
} from '@dreamerbird/camera-studio'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const scalarFields = [
  { key: 'color', label: '颜色', type: 'color' },
  { key: 'metalness', label: '金属度', type: 'range' },
  { key: 'roughness', label: '粗糙度', type: 'range' },
  { key: 'emissive', label: '自发光', type: 'color' },
  { key: 'opacity', label: '不透明度', type: 'range' },
] as const

const textureFields = [
  { key: 'mapBlobId', label: '基础颜色贴图' },
  { key: 'normalMapBlobId', label: '法线贴图' },
  { key: 'roughnessMapBlobId', label: '粗糙度贴图' },
  { key: 'metalnessMapBlobId', label: '金属度贴图' },
  { key: 'emissiveMapBlobId', label: '自发光贴图' },
] as const

type MaterialField = keyof MaterialValues

function message(error: unknown) {
  return error instanceof Error ? error.message : '材质操作失败'
}

export function MaterialPanel({
  api,
  objectId,
  storage,
  version,
  onChanged,
}: {
  api: CameraStudioApi
  objectId: string
  storage: WritableLibrarySource
  version: number
  onChanged?: () => Promise<void>
}) {
  const [slots, setSlots] = useState<MaterialSlot[]>([])
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = pending !== null

  useEffect(() => {
    let active = true
    setLoading(true)
    void api.materials.list({ objectId }).then((next) => {
      if (active) setSlots(next)
    }, (cause: unknown) => {
      if (!active) return
      setError(message(cause))
      toast.error(message(cause))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [api, objectId, version])

  const update = async (slot: MaterialSlot, field: MaterialField, value: string | number, file?: File) => {
    if (busy) return
    setPending(`${slot.slotId}:${field}`)
    setError(null)
    let uploadedBlobId: string | undefined
    let materialUpdated = false
    try {
      const nextValue = file ? await storage.putBlob(file) : value
      if (file) uploadedBlobId = nextValue as string
      await api.materials.update({
        objectId,
        slotId: slot.slotId,
        values: { [field]: nextValue },
      })
      materialUpdated = true
      setSlots((current) => current.map((candidate) => candidate.slotId === slot.slotId ? {
        ...candidate,
        values: { ...candidate.values, [field]: nextValue },
      } : candidate))
      await onChanged?.()
    } catch (cause) {
      if (uploadedBlobId && !materialUpdated) {
        await storage.deleteBlob(uploadedBlobId).catch(() => {})
      }
      setError(message(cause))
      toast.error(message(cause))
    } finally {
      setPending(null)
    }
  }

  const addKeyframe = async (slot: MaterialSlot, field: MaterialField) => {
    if (busy) return
    setPending(`${slot.slotId}:${field}:keyframe`)
    setError(null)
    try {
      await api.keyframes.set({
        objectId,
        propPath: ['materialOverrides', slot.slotKey, field],
        at: (await api.sequence.getState()).position,
        value: slot.values[field],
        snap: true,
      })
    } catch (cause) {
      setError(message(cause))
      toast.error(message(cause))
    } finally {
      setPending(null)
    }
  }

  const keyframeButton = (slot: MaterialSlot, field: MaterialField, label: string) => (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      aria-label={`添加 ${label} 关键帧`}
      title="添加关键帧"
      disabled={busy}
      data-testid={field === 'roughness' ? 'add-material-keyframe' : undefined}
      onClick={() => void addKeyframe(slot, field)}
    >
      <Diamond />
    </Button>
  )

  if (loading) return <p className="p-3 text-sm text-muted-foreground">材质加载中…</p>
  if (slots.length === 0) return <p className="p-3 text-sm text-muted-foreground">所选对象没有可编辑材质。</p>

  return (
    <div className="space-y-4 p-3">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {slots.map((slot) => (
        <section key={slot.slotId} className="rounded-xl border bg-card p-3" aria-label={`材质 ${slot.materialName}`}>
          <div className="mb-3">
            <h3 className="text-sm font-medium">{slot.materialName || '未命名材质'}</h3>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{slot.meshName}</p>
          </div>
          <div className="space-y-2.5">
            {scalarFields.map(({ key, label, type }) => {
              const id = `material-${slot.slotId}-${key}`
              return (
                <div key={key} className="grid grid-cols-[5.5rem_minmax(0,1fr)_1.5rem] items-center gap-2">
                  <label htmlFor={id} className="text-xs text-muted-foreground">{label}</label>
                  <div className="flex min-w-0 items-center gap-2">
                    <Input
                      id={id}
                      type={type}
                      min={type === 'range' ? 0 : undefined}
                      max={type === 'range' ? 1 : undefined}
                      step={type === 'range' ? 0.01 : undefined}
                      value={slot.values[key]}
                      disabled={busy}
                      data-testid={key === 'roughness' ? 'material-roughness' : `material-${key}`}
                      className={type === 'color' ? 'h-7 w-12 shrink-0 p-0.5' : 'h-7'}
                      onChange={(event) => void update(
                        slot,
                        key,
                        type === 'range' ? Number(event.target.value) : event.target.value,
                      )}
                    />
                    {type === 'range' && <span className="w-8 text-right text-xs tabular-nums">{slot.values[key]}</span>}
                  </div>
                  {keyframeButton(slot, key, label)}
                </div>
              )
            })}
            {textureFields.map(({ key, label }) => {
              const id = `material-${slot.slotId}-${key}`
              return (
                <div key={key} className="grid grid-cols-[5.5rem_minmax(0,1fr)_1.5rem] items-center gap-2">
                  <label htmlFor={id} className="text-xs text-muted-foreground">{label}</label>
                  <div className="flex min-w-0 items-center gap-1">
                    <Input
                      id={id}
                      type="file"
                      accept="image/*"
                      disabled={busy}
                      data-testid={`material-${key}`}
                      className="h-7 min-w-0 px-1 text-xs file:text-xs"
                      onChange={(event) => {
                        const file = event.target.files?.[0]
                        event.target.value = ''
                        if (file) void update(slot, key, '', file)
                      }}
                    />
                    {slot.values[key] && (
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={`清除${label}`}
                        disabled={busy}
                        onClick={() => void update(slot, key, '')}
                      >
                        <X />
                      </Button>
                    )}
                  </div>
                  {keyframeButton(slot, key, label)}
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
