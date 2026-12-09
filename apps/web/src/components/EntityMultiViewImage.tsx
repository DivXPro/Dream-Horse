import { useEffect, useRef, useState } from 'react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ImageArea, type ImagePreviewEdit } from './ImageArea.js'
import { EntityImageHistory } from './EntityImageHistory.js'
import type { EntityCardItem, EntityCardMultiView } from './EntityCardGrid.js'
import { useTranslation } from '../i18n/index.js'

export type SetImageView = 'main' | 'top' | 'multi'

export function useSetImageView(mainImageUrl: string | undefined, topView?: EntityCardMultiView, multiView?: EntityCardMultiView) {
  const hasTopView = topView?.imageUrl !== undefined
  const hasMultiView = multiView?.imageUrl !== undefined
  // Upload-only cards open on the scout photo. Generated views take
  // precedence on cards that support the generation workflow.
  const preferDerived = !mainImageUrl || topView?.onGenerate !== undefined || multiView?.onGenerate !== undefined
  const preferredView = preferDerived && hasMultiView ? 'multi' : preferDerived && hasTopView ? 'top' : 'main'
  const [view, setView] = useState<SetImageView>(preferredView)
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
  const selectView = (next: SetImageView) => {
    selectedView.current = true
    setView(next)
  }
  return { view, selectView }
}

export function EntityMultiViewImage({
  entityId,
  name,
  mainImageUrl,
  imageClassName,
  renderOverlay,
  topView = {},
  multiView = {},
  view,
  selectView,
  previewEdit,
  history,
}: {
  entityId: string
  name: string
  mainImageUrl: string | undefined
  imageClassName: string
  renderOverlay: (hasActiveImage: boolean) => React.ReactNode
  history: EntityCardItem['imageHistory']
  topView?: EntityCardMultiView | undefined
  multiView?: EntityCardMultiView | undefined
  view: SetImageView
  selectView: (view: SetImageView) => void
  previewEdit?: ImagePreviewEdit
}) {
  const { t } = useTranslation()
  const hasTopView = topView.imageUrl !== undefined
  const hasMultiView = multiView.imageUrl !== undefined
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
  const viewTabs = [
    ['main', t('entity.multiView.scoutTab'), `multi-view-main-${entityId}`],
    ['top', t('entity.multiView.topViewTab'), `top-view-derived-${entityId}`],
    ['multi', t('entity.multiView.multiViewTab'), `multi-view-derived-${entityId}`],
  ] as const

  const badge = (
    <Tabs value={view} onValueChange={(value) => selectView(value as SetImageView)}>
      <TabsList
        aria-label={t('entity.multiView.viewTabs', { name })}
        className="nodrag absolute top-2 left-2 z-10 max-w-[calc(100%_-_4.5rem)] rounded-full bg-black/55 p-0.5 text-white backdrop-blur-sm group-data-horizontal/tabs:h-7"
      >
        {viewTabs.map(([value, label, testId]) => (
          <TabsTrigger
            key={value}
            value={value}
            onClick={() => selectView(value)}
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

  const viewLabel = t(
    view === 'main'
      ? 'entity.multiView.scoutTab'
      : view === 'top'
        ? 'entity.multiView.topViewTab'
        : 'entity.multiView.multiViewTab',
  )

  const slot = view === 'main' ? 'set_scout' : view === 'top' ? 'set_top_view' : 'set_multi_view'
  return (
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
      />
      {renderOverlay(imageUrl !== null)}
    </EntityImageHistory>
  )
}
