import { useEffect, useState } from 'react'
import { Diamond, X } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type {
  CameraStudioApi,
  MaterialSlot,
  MaterialValues,
  WritableLibrarySource,
} from '@dreamerbird/camera-studio'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n'
import type { TFunction } from 'i18next'

type ScalarFieldKey = 'color' | 'metalness' | 'roughness' | 'emissive' | 'opacity'

const scalarFields: ReadonlyArray<{ key: ScalarFieldKey; labelKey: `stage.material.fields.${ScalarFieldKey}`; type: 'color' | 'range' }> = [
  { key: 'color', labelKey: 'stage.material.fields.color', type: 'color' },
  { key: 'metalness', labelKey: 'stage.material.fields.metalness', type: 'range' },
  { key: 'roughness', labelKey: 'stage.material.fields.roughness', type: 'range' },
  { key: 'emissive', labelKey: 'stage.material.fields.emissive', type: 'color' },
  { key: 'opacity', labelKey: 'stage.material.fields.opacity', type: 'range' },
]

type TextureFieldKey = 'mapBlobId' | 'normalMapBlobId' | 'roughnessMapBlobId' | 'metalnessMapBlobId' | 'emissiveMapBlobId'

const textureFields: ReadonlyArray<{ key: TextureFieldKey; labelKey: `stage.material.textureFields.${TextureFieldKey}` }> = [
  { key: 'mapBlobId', labelKey: 'stage.material.textureFields.mapBlobId' },
  { key: 'normalMapBlobId', labelKey: 'stage.material.textureFields.normalMapBlobId' },
  { key: 'roughnessMapBlobId', labelKey: 'stage.material.textureFields.roughnessMapBlobId' },
  { key: 'metalnessMapBlobId', labelKey: 'stage.material.textureFields.metalnessMapBlobId' },
  { key: 'emissiveMapBlobId', labelKey: 'stage.material.textureFields.emissiveMapBlobId' },
]

type MaterialField = keyof MaterialValues

function message(error: unknown, t: TFunction) {
  return error instanceof Error ? error.message : t('stage.material.operationFailed')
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
  const { t } = useTranslation()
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
      setError(message(cause, t))
      toast.error(message(cause, t))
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
      setError(message(cause, t))
      toast.error(message(cause, t))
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
      setError(message(cause, t))
      toast.error(message(cause, t))
    } finally {
      setPending(null)
    }
  }

  const keyframeButton = (slot: MaterialSlot, field: MaterialField, label: string) => (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      aria-label={t('stage.material.addKeyframeAria', { label })}
      title={t('stage.material.addKeyframeTitle')}
      disabled={busy}
      data-testid={field === 'roughness' ? 'add-material-keyframe' : undefined}
      onClick={() => void addKeyframe(slot, field)}
    >
      <Diamond />
    </Button>
  )

  if (loading) return <p className="p-3 text-sm text-muted-foreground">{t('stage.material.loading')}</p>
  if (slots.length === 0) return <p className="p-3 text-sm text-muted-foreground">{t('stage.material.empty')}</p>

  return (
    <div className="space-y-4 p-3">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {slots.map((slot) => (
        <section key={slot.slotId} className="rounded-xl border bg-card p-3" aria-label={t('stage.material.materialAria', { name: slot.materialName })}>
          <div className="mb-3">
            <h3 className="text-sm font-medium">{slot.materialName || t('stage.material.unnamed')}</h3>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{slot.meshName}</p>
          </div>
          <div className="space-y-2.5">
            {scalarFields.map(({ key, labelKey, type }) => {
              const id = `material-${slot.slotId}-${key}`
              const label = t(labelKey)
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
            {textureFields.map(({ key, labelKey }) => {
              const id = `material-${slot.slotId}-${key}`
              const label = t(labelKey)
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
                        aria-label={t('stage.material.clearAria', { label })}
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
