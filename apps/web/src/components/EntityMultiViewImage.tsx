import { useEffect, useState } from 'react'
import { Images, UploadSimple as ImageUp, ArrowsClockwise as RefreshCw, Trash as Trash2 } from '@phosphor-icons/react'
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
import { useTranslation } from '../i18n/index.js'

export function EntityMultiViewImage({
  entityId,
  name,
  mainImageUrl,
  topView,
  multiView,
  busy,
  mainActions,
  onUploadTop,
  onUploadMulti,
}: {
  entityId: string
  name: string
  mainImageUrl: string
  topView: EntityCardMultiView
  multiView: EntityCardMultiView
  busy: boolean
  mainActions?: React.ReactNode
  onUploadTop?: () => void
  onUploadMulti?: () => void
}) {
  const { t } = useTranslation()
  const hasTopView = topView.imageUrl !== undefined
  const hasMultiView = multiView.imageUrl !== undefined
  const [view, setView] = useState<'main' | 'top' | 'multi'>(
    hasMultiView ? 'multi' : hasTopView ? 'top' : 'main',
  )
  const [confirmView, setConfirmView] = useState<'top' | 'multi' | null>(null)
  useEffect(
    () => setView(hasMultiView ? 'multi' : hasTopView ? 'top' : 'main'),
    [hasMultiView, hasTopView],
  )
  const viewingTop = view === 'top' && hasTopView
  const viewingMulti = view === 'multi' && hasMultiView
  const imageUrl = viewingMulti ? multiView.imageUrl! : viewingTop ? topView.imageUrl! : mainImageUrl
  const imageAlt = viewingMulti
    ? t('entity.multiView.altMultiView', { name })
    : viewingTop
      ? t('entity.multiView.altTopView', { name })
      : name
  const previewImages = [
    { url: mainImageUrl, alt: name },
    ...(hasTopView ? [{ url: topView.imageUrl!, alt: t('entity.multiView.altTopView', { name }) }] : []),
    ...(hasMultiView
      ? [{ url: multiView.imageUrl!, alt: t('entity.multiView.altMultiView', { name }) }]
      : []),
  ]
  const requestGenerate = (kind: 'top' | 'multi') => {
    const hasImage = kind === 'top' ? hasTopView : hasMultiView
    if (hasImage) setConfirmView(kind)
    else if (kind === 'top') topView.onGenerate()
    else multiView.onGenerate()
  }

  const badge = (
    <Tabs value={view} onValueChange={(value) => setView(value as 'main' | 'top' | 'multi')}>
      <TabsList
        aria-label={t('entity.multiView.viewTabs', { name })}
        className="nodrag absolute top-2 left-2 z-10 rounded-full bg-black/45 p-0.5 text-white opacity-0 backdrop-blur-sm transition-opacity focus-within:opacity-100 group-hover:opacity-100"
      >
        <TabsTrigger
          value="main"
          data-testid={`multi-view-main-${entityId}`}
          className="rounded-full px-2 py-0.5 text-[11px] text-white/80 hover:text-white data-active:text-black"
        >
          {t('entity.multiView.scoutTab')}
        </TabsTrigger>
        <TabsTrigger
          value="top"
          data-testid={`top-view-derived-${entityId}`}
          className="rounded-full px-2 py-0.5 text-[11px] text-white/80 hover:text-white data-active:text-black"
        >
          {t('entity.multiView.topViewTab')}
        </TabsTrigger>
        <TabsTrigger
          value="multi"
          data-testid={`multi-view-derived-${entityId}`}
          className="rounded-full px-2 py-0.5 text-[11px] text-white/80 hover:text-white data-active:text-black"
        >
          {t('entity.multiView.multiViewTab')}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  )

  // 主图视图保留原有多视角快捷入口；俯视图操作在俯视 tab 内。
  const activeFacet = view === 'top' ? topView : multiView
  const activeKind = view === 'top' ? 'top' : 'multi'
  const activeHasImage = activeKind === 'top' ? hasTopView : activeKind === 'multi' ? hasMultiView : false
  const activeUpload = activeKind === 'top' ? onUploadTop : activeKind === 'multi' ? onUploadMulti : undefined
  const activeLabel = t(activeKind === 'top' ? 'entity.multiView.topViewTab' : 'entity.multiView.multiViewTab')

  const actions = busy ? undefined : (
    <div className="nodrag absolute right-2 bottom-2 z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
      {view === 'main' && mainActions}
      {activeFacet !== undefined && activeHasImage && activeFacet.onDelete !== undefined && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t('entity.multiView.deleteView', { label: activeLabel })}
          title={t(
            activeKind === 'top'
              ? 'entity.multiView.deleteTopViewTitle'
              : 'entity.multiView.deleteMultiViewTitle',
          )}
          className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
          data-testid={`delete-${activeKind}-view-${entityId}`}
          onClick={activeFacet.onDelete}
        >
          <Trash2 />
        </Button>
      )}
      {activeFacet !== undefined && activeUpload !== undefined && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t('entity.multiView.uploadView', { label: activeLabel })}
          title={t(
            activeKind === 'top'
              ? 'entity.multiView.uploadTopViewTitle'
              : 'entity.multiView.uploadMultiViewTitle',
          )}
          className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
          data-testid={`upload-${activeKind}-view-${entityId}`}
          onClick={activeUpload}
        >
          <ImageUp />
        </Button>
      )}
      {activeFacet !== undefined && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={
            activeHasImage
              ? t('entity.multiView.ariaRegenView', { label: activeLabel })
              : t('entity.multiView.ariaGenerateView', { label: activeLabel })
          }
          title={t(
            activeKind === 'top' ? 'entity.multiView.genTopViewTitle' : 'entity.multiView.genMultiViewTitle',
          )}
          className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
          data-testid={`gen-${activeKind}-view-${entityId}`}
          onClick={() => requestGenerate(activeKind!)}
        >
          <IconSwap state={activeHasImage ? 'a' : 'b'} iconA={<RefreshCw />} iconB={<Images />} />
        </Button>
      )}
    </div>
  )

  return (
    <>
      <ImageArea
        imageUrl={imageUrl}
        alt={imageAlt}
        className="absolute inset-0"
        previewImages={previewImages}
        badge={badge}
        {...(actions !== undefined ? { actions } : {})}
      />
      <AlertDialog open={confirmView !== null} onOpenChange={(open) => {
        if (!open) setConfirmView(null)
      }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t(confirmView === 'top' ? 'entity.multiView.regenTopViewTitle' : 'entity.multiView.regenMultiViewTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmView === 'top'
                ? t('entity.multiView.regenTopViewDetail')
                : t('entity.multiView.regenMultiViewDetail')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              data-testid={`confirm-${confirmView ?? 'multi'}-view-${entityId}`}
              onClick={() => {
                const target = confirmView
                setConfirmView(null)
                if (target === 'top') topView.onGenerate()
                else if (target === 'multi') multiView.onGenerate()
              }}
            >
              {t('entity.multiView.confirmReroll')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
