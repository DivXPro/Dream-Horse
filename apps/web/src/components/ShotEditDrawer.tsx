import { useEffect, useRef, useState } from 'react'
import { createId } from '@dreamloom/script-core'
import type { EpisodeId, SceneId, Shot, ShotId } from '@dreamloom/script-core'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { useAppRuntime } from '../runtime.js'

export type ShotEditDrawerProps = {
  open: boolean
  onOpenChange(open: boolean): void
  /** Existing shot to edit. Mutually exclusive with isNew. */
  shot?: Shot
  /** New-shot mode: the shot is not persisted until 保存. */
  isNew?: boolean
  defaultSceneId?: SceneId
  defaultEpisodeId?: EpisodeId
  defaultOrder?: number
  onSave(shot: Shot): void
  onDelete(shotId: ShotId): void
}

/**
 * Shot create/edit drawer. Local form state committed by a single onSave on
 * 保存 (mirrors EntityEditDrawer). Image upload goes straight through
 * assetStore and only stores the returned assetId; the AI 生成 button is a
 * disabled placeholder for the future generation task system.
 */
export function ShotEditDrawer({
  open,
  onOpenChange,
  shot,
  isNew = false,
  defaultSceneId,
  defaultEpisodeId,
  defaultOrder = 0,
  onSave,
  onDelete,
}: ShotEditDrawerProps) {
  const { assetStore } = useAppRuntime()
  const newIdRef = useRef((shot?.id ?? createId('shot')) as ShotId)

  const [framing, setFraming] = useState('')
  const [angle, setAngle] = useState('')
  const [movement, setMovement] = useState('')
  const [lens, setLens] = useState('')
  const [description, setDescription] = useState('')
  const [assetId, setAssetId] = useState<string | undefined>(undefined)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    setConfirmOpen(false)
    setUploadError(null)
    if (!shot) {
      newIdRef.current = createId('shot') as ShotId
    }
    setFraming(shot?.framing ?? '')
    setAngle(shot?.angle ?? '')
    setMovement(shot?.movement ?? '')
    setLens(shot?.lens ?? '')
    setDescription(shot?.description ?? '')
    setAssetId(shot?.assetId)
  }, [open, shot])

  const uploadImage = async (file: File) => {
    try {
      const { assetId: uploaded } = await assetStore.upload(file, 'storyboard_shot')
      setAssetId(uploaded)
      setUploadError(null)
    } catch {
      setUploadError('图片上传失败，请重试')
    }
  }

  const save = () => {
    const next: Shot = {
      id: shot?.id ?? newIdRef.current,
      episodeId: shot?.episodeId ?? (defaultEpisodeId as EpisodeId),
      sceneId: shot?.sceneId ?? (defaultSceneId as SceneId),
      order: shot?.order ?? defaultOrder,
      description,
      createdAt: shot?.createdAt ?? Date.now(),
    }
    if (shot?.canvasX !== undefined) next.canvasX = shot.canvasX
    if (shot?.canvasY !== undefined) next.canvasY = shot.canvasY
    if (framing.trim() !== '') next.framing = framing.trim()
    if (angle.trim() !== '') next.angle = angle.trim()
    if (movement.trim() !== '') next.movement = movement.trim()
    if (lens.trim() !== '') next.lens = lens.trim()
    if (assetId !== undefined) next.assetId = assetId
    onSave(next)
    onOpenChange(false)
  }

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange} disablePointerDismissal={confirmOpen}>
        <SheetContent className="overflow-y-auto sm:max-w-lg" data-testid="shot-edit-drawer">
          <SheetHeader>
            <SheetTitle>{isNew ? '新建镜头' : '编辑镜头'}</SheetTitle>
            <SheetDescription>填写镜头参数与描述，可上传参考图</SheetDescription>
          </SheetHeader>

          <div className="flex flex-col gap-5 px-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">分镜图</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <div className="flex h-40 items-center justify-center rounded-lg bg-muted">
                  {assetId ? (
                    <img
                      src={assetStore.url(assetId)}
                      alt="分镜图"
                      className="h-full w-full rounded-lg object-cover"
                    />
                  ) : (
                    <span className="text-xs text-muted-foreground">尚无分镜图</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    data-testid="shot-image-input"
                    type="file"
                    accept="image/*"
                    className="text-sm"
                    aria-label="上传图片"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      if (file) void uploadImage(file)
                    }}
                  />
                  <Button variant="outline" size="xs" disabled title="AI 生成即将上线">
                    生成
                  </Button>
                </div>
                {uploadError && (
                  <p className="text-sm text-destructive">{uploadError}</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm">镜头参数</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="flex gap-3">
                  <div className="flex flex-1 flex-col gap-1.5">
                    <label htmlFor="shot-framing-input" className="text-sm font-medium">景别</label>
                    <Input id="shot-framing-input" value={framing} onChange={(e) => setFraming(e.target.value)} placeholder="如 中近景 (MCU)" />
                  </div>
                  <div className="flex flex-1 flex-col gap-1.5">
                    <label htmlFor="shot-angle-input" className="text-sm font-medium">机位</label>
                    <Input id="shot-angle-input" value={angle} onChange={(e) => setAngle(e.target.value)} placeholder="如 平视" />
                  </div>
                </div>
                <div className="flex gap-3">
                  <div className="flex flex-1 flex-col gap-1.5">
                    <label htmlFor="shot-movement-input" className="text-sm font-medium">运动</label>
                    <Input id="shot-movement-input" value={movement} onChange={(e) => setMovement(e.target.value)} placeholder="如 固定" />
                  </div>
                  <div className="flex flex-1 flex-col gap-1.5">
                    <label htmlFor="shot-lens-input" className="text-sm font-medium">焦距</label>
                    <Input id="shot-lens-input" value={lens} onChange={(e) => setLens(e.target.value)} placeholder="如 50mm" />
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="shot-description-input" className="text-sm font-medium">镜头描述</label>
                  <Textarea id="shot-description-input" value={description} onChange={(e) => setDescription(e.target.value)} />
                </div>
              </CardContent>
            </Card>
          </div>

          <SheetFooter className="sticky bottom-0 z-10 flex-row justify-between border-t bg-popover">
            {!isNew && (
              <Button variant="destructive" onClick={() => setConfirmOpen(true)}>
                删除
              </Button>
            )}
            <Button className="ml-auto" onClick={save}>保存</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除镜头</AlertDialogTitle>
            <AlertDialogDescription>确定删除该镜头吗？此操作不可撤销。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setConfirmOpen(false)}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (shot) onDelete(shot.id)
                setConfirmOpen(false)
                onOpenChange(false)
              }}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
