import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'

export type EntityListRow = {
  id: string
  name: string
  classification: string
  description: string
  imageUrl?: string
}

/**
 * Presentational semantic table shared by entity 清单 tabs: thumbnail (or the
 * caller's emptyIcon placeholder), name, classification, truncated
 * description, and an outline xs edit action wired to onEdit(row.id).
 */
export function EntityListTable({
  rows,
  classificationLabel,
  emptyIcon: EmptyIcon,
  onEdit,
}: {
  rows: EntityListRow[]
  classificationLabel: string
  emptyIcon: LucideIcon
  onEdit: (id: string) => void
}) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-border text-left text-xs text-muted-foreground">
          <th className="py-2 pr-4 font-medium">图片</th>
          <th className="py-2 pr-4 font-medium">名称</th>
          <th className="py-2 pr-4 font-medium">{classificationLabel}</th>
          <th className="py-2 pr-4 font-medium">描述</th>
          <th className="py-2 font-medium">操作</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className="border-b border-border/60">
            <td className="py-2 pr-4">
              {row.imageUrl !== undefined ? (
                <img
                  src={row.imageUrl}
                  alt={row.name}
                  className="size-10 rounded-md object-cover"
                />
              ) : (
                <div className="flex size-10 items-center justify-center rounded-md border-2 border-dashed border-border bg-muted/40">
                  <EmptyIcon className="size-4 text-muted-foreground" strokeWidth={1.5} />
                </div>
              )}
            </td>
            <td className="py-2 pr-4 font-medium">{row.name}</td>
            <td className="py-2 pr-4 text-muted-foreground">{row.classification}</td>
            <td className="max-w-64 truncate py-2 pr-4 text-muted-foreground">
              {row.description}
            </td>
            <td className="py-2">
              <Button variant="outline" size="xs" onClick={() => onEdit(row.id)}>
                编辑{row.name}
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
