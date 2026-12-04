import { useEffect, useRef, useState } from 'react'
import { AlertDialog as AlertDialogPrimitive } from '@base-ui/react/alert-dialog'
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
import { IconSwap } from '@/components/ui/icon-swap'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ImageOverlayButton } from '@/components/ui/icon-tooltip'
import { ImageArea, type ImagePreviewEdit } from './ImageArea.js'
import { EntityImageHistory } from './EntityImageHistory.js'
import type { EntityCardItem, EntityCardMultiView } from './EntityCardGrid.js'
import { useTranslation } from '../i18n/index.js'

export function EntityMultiViewImage({
  entityId,
  name,
  mainImageUrl,
  imageClassName,
  renderOverlay,
  topView,
  multiView,
  busyTitle,
  mainActions,
  renderInpaint,
  previewEdit,
  onUploadTop,
  onUploadMulti,
  history,
}: {
  entityId: string
  name: string
  mainImageUrl: string | undefined
  imageClassName: string
  renderOverlay: (hasActiveImage: boolean) => React.ReactNode
  history: EntityCardItem['imageHistory']
  topView: EntityCardMultiView
  multiView: EntityCardMultiView
  busyTitle: string | undefined
  mainActions?: React.ReactNode
  renderInpaint?: (slot: 'top' | 'multi') => React.ReactNode
  previewEdit?: ImagePreviewEdit
  onUploadTop?: () => void
  onUploadMulti?: () => void
}) {
  const { t } = useTranslation()
  const busy = busyTitle !== undefined
  const imageActionState = { disabled: busy, title: busyTitle, tooltip: busyTitle }
  const hasTopView = topView.imageUrl !== undefined
  const hasMultiView = multiView.imageUrl !== undefined
  // Upload-only cards open on the scout photo. Generated views take
  // precedence on cards that support the generation workflow.
  const preferDerived = !mainImageUrl || topView.onGenerate !== undefined || multiView.onGenerate !== undefined
  const preferredView = preferDerived && hasMultiView ? 'multi' : preferDerived && hasTopView ? 'top' : 'main'
  const [view, setView] = useState<'main' | 'top' | 'multi'>(preferredView)
  const [confirmView, setConfirmView] = useState<'top' | 'multi' | null>(null)
  const generateTrigger = useRef<HTMLButtonElement>(null)
  const selectedView = useRef(false)
  const previousViews = useRef({ hasTopView, hasMultiView })
  useEffect(() => {
    const previous = previousViews.current
    previousViews.current = { hasTopView, hasMultiView }
    setView((current) => {
      const removed = (current === 'top' && previous.hasTopView && !hasTopView)
        || (current === 'multi' && previous.hasMultiView && !hasMultiView)
      if (selectedView.current && !removed) return current
      return preferredView
    })
  }, [hasMultiView, hasTopView, preferredView])
  const imageUrl =
    view === 'main' ? (mainImageUrl ?? null) : view === 'top' ? (topView.imageUrl ?? null) : (multiView.imageUrl ?? null)
  const imageAlt = view === 'multi'
    ? t('entity.multiView.altMultiView', { name })
    : view === 'top'
      ? t('entity.multiView.altTopView', { name })
      : name
  const previewImages = [
    ...(mainImageUrl ? [{ url: mainImageUrl, alt: name, role: 'main' as const }] : []),
    ...(hasTopView ? [{ url: topView.imageUrl!, alt: t('entity.multiView.altTopView', { name }), role: 'top_view' as const }] : []),
    ...(hasMultiView
      ? [{ url: multiView.imageUrl!, alt: t('entity.multiView.altMultiView', { name }), role: 'multi_view' as const }]
      : []),
  ]
  const requestGenerate = (kind: 'top' | 'multi') => {
    const hasImage = kind === 'top' ? hasTopView : hasMultiView
    if (hasImage) setConfirmView(kind)
    else if (kind === 'top') topView.onGenerate?.()
    else multiView.onGenerate?.()
  }
  const viewTabs = [
    ['main', t('entity.multiView.scoutTab'), `multi-view-main-${entityId}`],
    ['top', t('entity.multiView.topViewTab'), `top-view-derived-${entityId}`],
    ['multi', t('entity.multiView.multiViewTab'), `multi-view-derived-${entityId}`],
  ] as const

  const badge = (
    <Tabs value={view} onValueChange={(value) => {
      selectedView.current = true
      setView(value as 'main' | 'top' | 'multi')
    }}>
      <TabsList
        aria-label={t('entity.multiView.viewTabs', { name })}
        className="nodrag absolute top-2 left-2 z-10 rounded-full bg-black/45 p-0.5 text-white opacity-0 backdrop-blur-sm transition-opacity group-data-horizontal/tabs:h-6 focus-within:opacity-100 group-hover:opacity-100"
      >
        {viewTabs.map(([value, label, testId]) => (
          <TabsTrigger
            key={value}
            value={value}
            onClick={() => { selectedView.current = true }}
            aria-label={label}
            data-testid={testId}
            title={label}
            className="min-w-0 rounded-full px-1.5 py-0 text-[10px] leading-none text-white/80 not-data-active:hover:text-white"
          >
            <span className="truncate">{label}</span>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )

  // 主图视图保留原有多视角快捷入口；俯视图操作在俯视 tab 内。
  const activeFacet = view === 'top' ? topView : multiView
  const activeKind = view === 'top' ? 'top' : 'multi'
  const activeHasImage = activeKind === 'top' ? hasTopView : activeKind === 'multi' ? hasMultiView : false
  const activeUpload = activeKind === 'top' ? onUploadTop : activeKind === 'multi' ? onUploadMulti : undefined
  const activeLabel = t(activeKind === 'top' ? 'entity.multiView.topViewTab' : 'entity.multiView.multiViewTab')
  const viewLabel = t(
    view === 'main'
      ? 'entity.multiView.scoutTab'
      : view === 'top'
        ? 'entity.multiView.topViewTab'
        : 'entity.multiView.multiViewTab',
  )

  const actions = (
    <div className="nodrag absolute right-2 bottom-2 z-10 flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
      {view === 'main' && mainActions}
      {view !== 'main' && activeHasImage && renderInpaint?.(activeKind)}
      {activeFacet !== undefined && activeHasImage && activeFacet.onDelete !== undefined && (
        <ImageOverlayButton
          label={t('entity.multiView.deleteView', { label: activeLabel })}
          data-testid={`delete-${activeKind}-view-${entityId}`}
          {...imageActionState}
          onClick={activeFacet.onDelete}
        >
          <Trash2 />
        </ImageOverlayButton>
      )}
      {activeFacet !== undefined && activeUpload !== undefined && (
        <ImageOverlayButton
          label={t('entity.multiView.uploadView', { label: activeLabel })}
          data-testid={`upload-${activeKind}-view-${entityId}`}
          {...imageActionState}
          onClick={activeUpload}
        >
          <ImageUp />
        </ImageOverlayButton>
      )}
      {activeFacet.onGenerate && (
        <ImageOverlayButton
          ref={generateTrigger}
          label={
            activeHasImage
              ? t('entity.multiView.ariaRegenView', { label: activeLabel })
              : t('entity.multiView.ariaGenerateView', { label: activeLabel })
          }
          data-testid={`gen-${activeKind}-view-${entityId}`}
          {...imageActionState}
          onClick={() => requestGenerate(activeKind!)}
        >
          <IconSwap state={activeHasImage ? 'a' : 'b'} iconA={<RefreshCw />} iconB={<Images />} />
        </ImageOverlayButton>
      )}
    </div>
  )

  const slot = view === 'main' ? 'set_scout' : view === 'top' ? 'set_top_view' : 'set_multi_view'
  return (
    <>
      <EntityImageHistory history={history?.[slot]} slot={slot} alt={imageAlt}>
        <ImageArea
          imageUrl={imageUrl}
          alt={imageAlt}
          placeholder={t('entity.multiView.emptyView', { label: viewLabel })}
          className={imageClassName}
          previewImages={previewImages}
          {...(previewEdit && { previewEdit: { ...previewEdit, activeRole: view === 'main' ? 'main' : view === 'top' ? 'top_view' : 'multi_view' } })}
          collectionTitle={name}
          badge={badge}
          actions={actions}
        />
        {renderOverlay(imageUrl !== null)}
      </EntityImageHistory>
      <AlertDialog open={confirmView !== null} onOpenChange={(open) => {
        if (!open) setConfirmView(null)
      }}>
        <AlertDialogContent finalFocus={(closeType) => closeType === 'keyboard' ? generateTrigger.current : false}>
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
            <AlertDialogPrimitive.Close
              onClick={() => {
                if (confirmView === 'top') topView.onGenerate?.()
                else if (confirmView === 'multi') multiView.onGenerate?.()
              }}
              render={<AlertDialogAction disabled={busy} data-testid={`confirm-${confirmView ?? 'multi'}-view-${entityId}`}>
                {t('entity.multiView.confirmReroll')}
              </AlertDialogAction>}
            />
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
