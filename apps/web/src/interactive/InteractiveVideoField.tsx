import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { DramaSnapshot, InteractiveNode } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { useTranslation } from '../i18n/index.js'
import { useAppRuntime } from '../runtime.js'

export type InteractiveVideoFieldProps = {
  node: InteractiveNode
  onChange: (media: { kind: 'video'; assetId?: string } | undefined) => void
}

export function InteractiveVideoField({ node, onChange }: InteractiveVideoFieldProps) {
  const { dramaId } = useAppRuntime()
  const key = JSON.stringify([dramaId, node.id, node.sceneId, node.media?.kind, node.media?.assetId])
  return <VideoField key={key} node={node} onChange={onChange} />
}

function projectVideos(snapshot: DramaSnapshot, currentAssetId: string | undefined) {
  const videos = new Map<string, string>()
  for (const roll of Object.values(snapshot.productionRolls ?? {})) {
    for (const video of roll.videoNodes ?? []) videos.set(video.assetId, video.name)
    if (roll.videoSelectedAssetId && !videos.has(roll.videoSelectedAssetId)) {
      videos.set(roll.videoSelectedAssetId, roll.name ?? '')
    }
  }
  for (const flow of snapshot.interactiveProject?.flows ?? []) {
    for (const node of flow.nodes) {
      const assetId = node.media?.assetId
      if (assetId && !videos.has(assetId)) videos.set(assetId, node.name)
    }
  }
  if (currentAssetId) videos.delete(currentAssetId)
  return [...videos].map(([assetId, name]) => ({ assetId, name: name.trim() || assetId }))
}

function VideoField({ node, onChange }: InteractiveVideoFieldProps) {
  const { assetStore, session } = useAppRuntime()
  const { i18n } = useTranslation()
  const chinese = i18n.resolvedLanguage === 'zh-CN'
  const inputId = useId()
  const pendingUpload = useRef<symbol | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [videos, setVideos] = useState<ReturnType<typeof projectVideos>>([])
  const assetId = node.media?.assetId

  useLayoutEffect(() => () => {
    pendingUpload.current = null
  }, [])

  async function uploadVideo(file: File) {
    const request = Symbol()
    pendingUpload.current = request
    setUploadError(false)
    setUploading(true)
    try {
      const { assetId: uploadedAssetId } = await assetStore.upload(file, 'production_video')
      if (pendingUpload.current !== request) return
      setPreviewing(false)
      onChange({ kind: 'video', assetId: uploadedAssetId })
    } catch {
      if (pendingUpload.current === request) setUploadError(true)
    } finally {
      if (pendingUpload.current === request) {
        pendingUpload.current = null
        setUploading(false)
      }
    }
  }

  function changeVideo(assetId?: string) {
    pendingUpload.current = null
    setUploading(false)
    setUploadError(false)
    setPreviewing(false)
    onChange(assetId ? { kind: 'video', assetId } : { kind: 'video' })
  }

  const uploadLabel = assetId ? (chinese ? '更换视频' : 'Replace video') : (chinese ? '上传视频' : 'Upload video')
  const pickerLabel = chinese ? '选择项目视频' : 'Choose a project video'
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        {assetId && (
          <>
            <Button type="button" variant="outline" size="sm" aria-expanded={previewing}
              onClick={() => setPreviewing((isPreviewing) => !isPreviewing)}>
              {previewing ? (chinese ? '收起视频' : 'Hide video') : (chinese ? '播放视频' : 'Play video')}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => changeVideo()}>
              {chinese ? '移除视频' : 'Remove video'}
            </Button>
          </>
        )}
        <Popover open={pickerOpen} onOpenChange={(open) => {
          if (open) setVideos(projectVideos(session.exportSnapshot(), assetId))
          setPickerOpen(open)
        }}>
          <PopoverTrigger render={<Button type="button" variant="outline" size="sm" />}>
            {pickerLabel}
          </PopoverTrigger>
          <PopoverContent align="start" className="grid gap-2">
            <PopoverTitle>{pickerLabel}</PopoverTitle>
            {videos.length > 0 ? (
              <ul className="max-h-48 space-y-1 overflow-y-auto">
                {videos.map(({ assetId, name }) => (
                  <li key={assetId}>
                    <Button type="button" variant="ghost" size="sm"
                      className="h-auto w-full justify-start whitespace-normal py-1.5 text-left [overflow-wrap:anywhere]"
                      onClick={() => {
                        setPickerOpen(false)
                        changeVideo(assetId)
                      }}>
                      {name}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">
                {chinese ? '没有其他已保存的项目视频。' : 'There are no other saved project videos.'}
              </p>
            )}
          </PopoverContent>
        </Popover>
      </div>
      {previewing && assetId && <VideoPreview key={assetId} url={assetStore.url(assetId)} />}
      <div className="grid gap-1.5">
        <label className="text-xs font-medium" htmlFor={inputId}>{uploadLabel}</label>
        <Input
          id={inputId}
          type="file"
          accept="video/*"
          disabled={uploading}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void uploadVideo(file)
          }}
        />
      </div>
      {uploading && <p className="text-xs text-muted-foreground" role="status">{chinese ? '正在上传视频…' : 'Uploading video…'}</p>}
      {uploadError && (
        <p className="text-xs text-destructive" role="alert">
          {chinese ? '视频上传失败，请重试。' : 'Could not upload the video. Try again.'}
        </p>
      )}
    </div>
  )
}

function VideoPreview({ url }: { url: string }) {
  const { i18n } = useTranslation()
  const chinese = i18n.resolvedLanguage === 'zh-CN'
  const [failed, setFailed] = useState(false)

  if (!url || failed) {
    return <p role="alert" className="text-xs text-destructive">
      {chinese ? '无法播放这个视频，请更换文件。' : 'This video could not be played. Replace the file.'}
    </p>
  }
  return <video className="max-h-48 w-full rounded-md bg-black" src={url} controls playsInline preload="metadata"
    aria-label={chinese ? '成片预览' : 'Final video preview'} onError={() => setFailed(true)} />
}
