import { useRef, useState, type RefObject } from 'react'
import { ArrowLeft, CaretRight, CircleNotch, Cube, FolderOpen, MagicWand, Plus, TextT, Upload, X, type Icon } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { IconSwap } from '@/components/ui/icon-swap'
import { InputClear } from '@/components/ui/input-clear'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslation } from '@/i18n'
import { useProductionFlow } from './flow-context.js'
import { EntityPickerContent, useProductionEntityGroups, type ProductionEntityKind } from './ProductionEntityPicker.js'

type NodeAction = { id: string; label: string; icon: Icon; action(): void; opensPicker?: boolean; busy?: boolean }

export function ProductionAddNodeMenu({ trigger, uploading, onAddText, onAddImage, onPickStage, onPickLibrary, onUpload }: {
  trigger: RefObject<HTMLButtonElement | null>
  uploading: boolean
  onAddText(): void
  onAddImage(): void
  onPickStage(): void
  onPickLibrary(): void
  onUpload(): void
}) {
  const { t } = useTranslation()
  const { references, addNode } = useProductionFlow()
  const groups = useProductionEntityGroups()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [entityKind, setEntityKind] = useState<ProductionEntityKind>()
  const searchInput = useRef<HTMLInputElement>(null)
  const entityGroup = groups.find(({ kind }) => kind === entityKind)
  const visibleNodeIds = new Set([
    ...references.characters.map(({ id }) => `character:${id}`),
    ...references.props.map(({ id }) => `prop:${id}`),
    ...references.sets.map(({ id }) => `set:${id}`),
  ])
  const label = t('production.toolbar.addNodes')
  const searchLabel = t('production.toolbar.searchNodes')

  const closeAndRun = (action: () => void) => () => {
    setOpen(false)
    action()
  }
  const categories: NodeAction[][] = [
    [
      { id: 'text', label: t('production.toolbar.addText'), icon: TextT, action: closeAndRun(onAddText) },
      { id: 'image', label: t('production.toolbar.addImage'), icon: MagicWand, action: closeAndRun(onAddImage) },
      ...groups.map((group) => ({
        id: group.kind, label: t('production.toolbar.addCardAria', { kind: group.label }), icon: group.icon,
        action: () => setEntityKind(group.kind), opensPicker: true,
      })),
      { id: 'stage', label: t('production.media.addStage'), icon: Cube, action: closeAndRun(onPickStage), opensPicker: true },
    ],
    [
      { id: 'library', label: t('production.media.importLibrary'), icon: FolderOpen, action: closeAndRun(onPickLibrary), opensPicker: true },
      { id: 'upload', label: t('production.media.upload'), icon: uploading ? CircleNotch : Upload, action: closeAndRun(onUpload), busy: uploading },
    ],
  ]
  const keyword = query.trim().toLocaleLowerCase()
  const matches = categories.map((rows) => ({
    id: rows[0]?.id,
    actions: rows.filter(({ label: rowLabel }) => rowLabel.toLocaleLowerCase().includes(keyword)),
  })).filter(({ actions }) => actions.length > 0)

  return (
    <Popover open={open} onOpenChange={(nextOpen) => {
      if (nextOpen) {
        setQuery('')
        setEntityKind(undefined)
      }
      setOpen(nextOpen)
    }}>
      <PopoverTrigger render={<Button ref={trigger} size="icon" variant="accent" className="rounded-full" aria-label={label} title={label} />}>
        <IconSwap state={open ? 'b' : 'a'} iconA={<Plus />} iconB={<X />} />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={12}
        aria-label={label}
        initialFocus={searchInput}
        className="w-72 max-w-[calc(100vw-2rem)] max-h-(--available-height) overflow-y-auto overscroll-contain rounded-xl p-2"
      >
        {entityGroup ? (
          <>
            <Button variant="ghost" size="sm" className="mb-2 justify-start" onClick={() => setEntityKind(undefined)}>
              <ArrowLeft className="rtl:rotate-180" />
              {label}
            </Button>
            <EntityPickerContent
              key={entityGroup.kind}
              group={entityGroup}
              isVisible={(nodeId) => visibleNodeIds.has(nodeId)}
              onAdd={(nodeId) => {
                setOpen(false)
                addNode(nodeId)
              }}
              autoFocus
            />
          </>
        ) : (
          <>
            <InputClear ref={searchInput} value={query} onChange={setQuery} aria-label={searchLabel} placeholder={searchLabel} autoFocus />
            <div className="mt-2 flex flex-col gap-1 divide-y divide-border/70">
              {matches.map(({ id: categoryId, actions }) => (
                <div key={categoryId} className="flex flex-col gap-0.5 pb-1 last:pb-0">
                  {actions.map(({ id, label: rowLabel, icon: Icon, action, opensPicker, busy }) => (
                    <Button key={id} variant="ghost" data-testid={`production-add-${id}`} disabled={busy} aria-busy={busy}
                      className="h-9 min-w-0 justify-start gap-2.5 px-1.5 text-start" onClick={action}>
                      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                        <Icon className={busy ? 'motion-safe:animate-spin' : undefined} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">{rowLabel}</span>
                      {opensPicker && <CaretRight className="size-3 text-muted-foreground rtl:rotate-180" aria-hidden />}
                    </Button>
                  ))}
                </div>
              ))}
              {matches.length === 0 && (
                <p role="status" className="px-2 py-3 text-center text-xs text-muted-foreground">{t('production.toolbar.noNodeMatch')}</p>
              )}
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
