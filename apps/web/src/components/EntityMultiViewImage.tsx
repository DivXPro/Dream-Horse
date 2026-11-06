import { useEffect, useState } from 'react'
import { Images, ImageUp, RefreshCw, Trash2 } from 'lucide-react'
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
import { IconSwap } from '@/components/ui/icon-swap'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ImageArea } from './ImageArea.js'
import type { EntityCardMultiView } from './EntityCardGrid.js'

export function EntityMultiViewImage({
  entityId,
  name,
  mainImageUrl,
  multiView,
  busy,
  mainActions,
  onUpload,
}: {
  entityId: string
  name: string
  mainImageUrl: string
  multiView: EntityCardMultiView
  busy: boolean
  mainActions?: React.ReactNode
  onUpload?: () => void
}) {
  const hasMultiView = multiView.imageUrl !== undefined
  const [view, setView] = useState<'main' | 'multi'>(hasMultiView ? 'multi' : 'main')
  const [confirmOpen, setConfirmOpen] = useState(false)
  useEffect(() => setView(hasMultiView ? 'multi' : 'main'), [hasMultiView])
  const viewingMulti = view === 'multi' && hasMultiView
  const imageUrl = viewingMulti ? multiView.imageUrl! : mainImageUrl
  const previewImages = [
    { url: mainImageUrl, alt: name },
    ...(hasMultiView ? [{ url: multiView.imageUrl!, alt: `${name}多视角` }] : []),
  ]
  const requestGenerate = () => (hasMultiView ? setConfirmOpen(true) : multiView.onGenerate())

  const badge = hasMultiView ? (
    <Tabs value={view} onValueChange={(value) => setView(value as 'main' | 'multi')}>
      <TabsList
        aria-label={`${name}堪景图视图`}
        className="nodrag absolute top-2 left-2 z-10 rounded-full bg-black/45 p-0.5 text-white opacity-0 backdrop-blur-sm transition-opacity focus-within:opacity-100 group-hover:opacity-100"
      >
        <TabsTrigger
          value="main"
          data-testid={`multi-view-main-${entityId}`}
          className="rounded-full px-2 py-0.5 text-[11px] text-white/80 hover:text-white data-active:text-black"
        >
          堪景图
        </TabsTrigger>
        <TabsTrigger
          value="multi"
          data-testid={`multi-view-derived-${entityId}`}
          className="rounded-full px-2 py-0.5 text-[11px] text-white/80 hover:text-white data-active:text-black"
        >
          多视角
        </TabsTrigger>
      </TabsList>
    </Tabs>
  ) : undefined

  const actions = busy ? undefined : (
    <div className="nodrag absolute right-2 bottom-2 z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
      {!viewingMulti && mainActions}
      {viewingMulti && multiView.onDelete !== undefined && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="删除多视角"
          title="删除多视角(堪景图保留)"
          className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
          data-testid={`delete-multi-view-${entityId}`}
          onClick={multiView.onDelete}
        >
          <Trash2 />
        </Button>
      )}
      {onUpload !== undefined && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="上传多视角"
          title="上传多视角合成图"
          className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
          data-testid={`upload-multi-view-${entityId}`}
          onClick={onUpload}
        >
          <ImageUp />
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={hasMultiView ? '重抽多视角' : '生成多视角'}
        title={hasMultiView ? '以当前堪景图重抽多视角' : '以堪景图生成多视角'}
        className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
        data-testid={`gen-multi-view-${entityId}`}
        onClick={requestGenerate}
      >
        <IconSwap state={hasMultiView ? 'a' : 'b'} iconA={<RefreshCw />} iconB={<Images />} />
      </Button>
    </div>
  )

  return (
    <>
      <ImageArea
        imageUrl={imageUrl}
        alt={viewingMulti ? `${name}多视角` : name}
        className="absolute inset-0"
        previewImages={previewImages}
        {...(badge !== undefined ? { badge } : {})}
        {...(actions !== undefined ? { actions } : {})}
      />
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>重抽多视角</AlertDialogTitle>
            <AlertDialogDescription>
              以当前堪景图重新生成多视角合成图，现有多视角图会被替换。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              data-testid={`confirm-multi-view-${entityId}`}
              onClick={() => {
                setConfirmOpen(false)
                multiView.onGenerate()
              }}
            >
              确认重抽
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
