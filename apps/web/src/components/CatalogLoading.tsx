import type { ReactNode } from 'react'

type CatalogLoadingProps = {
  label: string
  listLabel: string
  className?: string | undefined
  children: ReactNode
}

export function CatalogLoading({ label, listLabel, className = 'catalog-card-grid', children }: CatalogLoadingProps) {
  return (
    <>
      <p role="status" className="sr-only">{label}</p>
      <div role="list" aria-label={listLabel} aria-busy="true" className={className}>
        {children}
      </div>
    </>
  )
}
