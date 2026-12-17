import { useEffect, useRef, useState } from 'react'
import { ImageArea, type ImagePreviewEdit } from './ImageArea.js'
import { EntityImageHistory } from './EntityImageHistory.js'
import { ImageViewTabs } from './ImageViewTabs.js'
import type { EntityCardItem, EntityCardMultiView } from './EntityCardGrid.js'
import { useTranslation } from '../i18n/index.js'

type SetImageView = 'main' | 'top'

export function useSetImageView(mainImageUrl: string | undefined, topView?: EntityCardMultiView) {
  const hasTopView = topView?.imageUrl !== undefined
  // Upload-only cards open on the scout photo. Generated views take
  // precedence on cards that support the generation workflow.
  const preferDerived = !mainImageUrl || topView?.onGenerate !== undefined
  const preferredView = preferDerived && hasTopView ? 'top' : 'main'
  const [view, setView] = useState<SetImageView>(preferredView)
  const selectedView = useRef(false)
  const previousTopView = useRef(hasTopView)
  useEffect(() => {
    const removed = previousTopView.current && !hasTopView
    previousTopView.current = hasTopView
    setView((current) => {
      if (selectedView.current && !(current === 'top' && removed)) return current
      return preferredView
    })
  }, [hasTopView, preferredView])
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
  view: SetImageView
  selectView: (view: SetImageView) => void
  previewEdit?: ImagePreviewEdit
}) {
  const { t } = useTranslation()
  const hasTopView = topView.imageUrl !== undefined
  const imageUrl = (view === 'top' ? topView.imageUrl : mainImageUrl) ?? null
  const imageAlt = view === 'top' ? t('entity.multiView.altTopView', { name }) : name
  const previewImages = [
    ...(mainImageUrl ? [{ url: mainImageUrl, alt: name, role: 'main' as const }] : []),
    ...(hasTopView ? [{ url: topView.imageUrl!, alt: t('entity.multiView.altTopView', { name }), role: 'top_view' as const }] : []),
  ]
  const badge = (
    <ImageViewTabs
      value={view}
      label={t('entity.multiView.viewTabs', { name })}
      options={[
        { value: 'main', label: t('entity.multiView.scoutTab'), testId: `multi-view-main-${entityId}` },
        { value: 'top', label: t('entity.multiView.topViewTab'), testId: `top-view-derived-${entityId}` },
      ]}
      onChange={selectView}
      onReselect={() => selectView(view)}
    />
  )

  const viewLabel = t(view === 'top' ? 'entity.multiView.topViewTab' : 'entity.multiView.scoutTab')
  const slot = view === 'top' ? 'set_top_view' : 'set_scout'
  return (
    <EntityImageHistory history={history?.[slot]} slot={slot} alt={imageAlt}>
      <ImageArea
        imageUrl={imageUrl}
        alt={imageAlt}
        placeholder={t('entity.multiView.emptyView', { label: viewLabel })}
        className={imageClassName}
        previewImages={previewImages}
        {...(previewEdit && { previewEdit: { ...previewEdit, activeRole: view === 'top' ? 'top_view' : 'main' } })}
        collectionTitle={name}
        badge={badge}
      />
      {renderOverlay(imageUrl !== null)}
    </EntityImageHistory>
  )
}
