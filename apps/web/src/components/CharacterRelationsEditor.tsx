import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Combobox } from '@base-ui/react/combobox'
import { createId, type Character, type EntityRelation } from '@dreamloom/script-core'
import { ArrowRight, CaretRight, Plus } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { InputClear } from '@/components/ui/input-clear'
import { useTranslation } from '@/i18n/index.js'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'

type RelationEdit = { before: EntityRelation | undefined; after: EntityRelation | null }
export type RelationEdits = ReadonlyMap<string, RelationEdit>

type Composer = {
  relation: EntityRelation | undefined
  peerId: string | null
  incoming: boolean
  label: string
}

type Props = {
  characterId: string
  characterName: string
  characters: readonly Character[]
  relations: readonly EntityRelation[]
  edits: RelationEdits
  saving: boolean
  onEditsChange: (edits: RelationEdits) => void
  onEditingChange: (editing: boolean) => void
  onDraftChange: (changed: boolean) => void
}

export function CharacterRelationsEditor({
  characterId, characterName, characters, relations, edits, saving, onEditsChange, onEditingChange, onDraftChange,
}: Props) {
  const { t } = useTranslation()
  const headingId = useId()
  const targetId = useId()
  const labelId = useId()
  const cardRef = useRef<HTMLDivElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const undoRef = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef<{ row?: string | undefined; undo?: true | undefined } | null>(null)
  const [query, setQuery] = useState('')
  const [composer, setComposer] = useState<Composer | null>(null)
  const [peerInput, setPeerInput] = useState('')
  const [recentId, setRecentId] = useState<string>()
  const [removal, setRemoval] = useState<{ id: string; removed: RelationEdit; previous: RelationEdit | undefined }>()

  const names = new Map<string, string>(characters.map(({ id, name }) => [id, name]))
  names.set(characterId, characterName)
  const nameOf = (id: string) => names.get(id) ?? t('entity.drawer.unknownPeer')
  const peerOf = (relation: EntityRelation) => relation.fromId === characterId ? relation.toId : relation.fromId
  const peers = characters.filter((character) => character.id !== characterId)

  // Keep untouched relations live. A draft only overlays the edges it changes.
  const related = new Map(relations
    .filter(({ fromId, toId }) => fromId === characterId || toId === characterId)
    .map((relation) => [relation.id, relation]))
  for (const [id, { before, after }] of edits) {
    if (after === null) related.delete(id)
    else if (!before || related.has(id)) related.set(id, after)
  }
  const all = [...related.values()].sort((left, right) => right.createdAt - left.createdAt)
  const keywords = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const visible = all.filter((relation) => {
    const text = `${nameOf(peerOf(relation))} ${relation.label}`.toLocaleLowerCase()
    return keywords.every((keyword) => text.includes(keyword))
  })
  const recent = recentId && edits.has(recentId) && all.find(({ id }) => id === recentId)
  const showRecent = recent && !visible.includes(recent)
  const showUndo = removal && edits.get(removal.id) === removal.removed

  const selectedPeer = composer?.peerId ? { id: composer.peerId, name: nameOf(composer.peerId) } : null
  const canApply = selectedPeer && peerInput === selectedPeer.name && !!composer?.label.trim()
  const selectedPeerName = selectedPeer?.name ?? t('entity.drawer.relationTargetLabel.character')
  const direction = composer?.incoming ? `${selectedPeerName} → ${characterName}` : `${characterName} → ${selectedPeerName}`

  const draftChanged = composer !== null && (peerInput !== '' || composer.label !== '' || composer.incoming)
  useLayoutEffect(() => {
    onDraftChange(draftChanged)
  }, [draftChanged, onDraftChange])

  useLayoutEffect(() => {
    if (composer || !returnFocus.current) return
    const { row, undo } = returnFocus.current
    returnFocus.current = null
    const button = row && Array.from(cardRef.current?.querySelectorAll<HTMLButtonElement>('[data-relation-id]') ?? [])
      .find((candidate) => candidate.dataset.relationId === row)
    const target = (undo && undoRef.current) || button || addRef.current
    target?.focus()
  })

  function openComposer(relation?: EntityRelation) {
    const peerId = relation ? peerOf(relation) : null
    setComposer({ relation, peerId, incoming: relation?.toId === characterId, label: relation?.label ?? '' })
    setPeerInput(peerId ? nameOf(peerId) : '')
    onEditingChange(true)
  }

  function closeComposer(row?: string, undo?: true) {
    returnFocus.current = { row, undo }
    setComposer(null)
    onEditingChange(false)
  }

  function apply() {
    if (!composer || !selectedPeer || !canApply) return
    const { relation, incoming } = composer
    const next: EntityRelation = {
      id: relation?.id ?? createId('relation'),
      createdAt: relation?.createdAt ?? Date.now(),
      fromId: incoming ? selectedPeer.id : characterId,
      toId: incoming ? characterId : selectedPeer.id,
      label: composer.label.trim(),
    }
    const previous = edits.get(next.id)
    const before = previous ? previous.before : relation
    const updated = new Map(edits)
    if (before?.label === next.label && before.fromId === next.fromId && before.toId === next.toId) updated.delete(next.id)
    else updated.set(next.id, { before, after: next })
    if (!relation) setRecentId(next.id)
    onEditsChange(updated)
    closeComposer(next.id)
  }

  function remove(relation: EntityRelation) {
    const previous = edits.get(relation.id)
    const removed = { before: previous ? previous.before : relation, after: null }
    onEditsChange(new Map(edits).set(relation.id, removed))
    setRemoval({ id: relation.id, removed, previous })
    closeComposer(undefined, true)
  }

  function undoRemove() {
    if (!showUndo) return
    const { id, previous } = removal
    const updated = new Map(edits)
    if (previous) updated.set(id, previous)
    else updated.delete(id)
    onEditsChange(updated)
    setRemoval(undefined)
    returnFocus.current = { row: id }
  }

  function renderRelation(relation: EntityRelation) {
    const from = nameOf(relation.fromId)
    const to = nameOf(relation.toId)
    const pending = edits.has(relation.id) ? t('entity.drawer.relationEditor.pending') : null
    return (
      <li key={relation.id} className="min-w-0">
        <Button
          type="button"
          variant="outline"
          className="h-[38px] w-full min-w-0 justify-start gap-2 rounded-lg border-border/60 bg-muted/15 px-2.5 text-left text-xs font-normal hover:bg-muted/70 dark:border-border/70 dark:bg-muted/25 dark:hover:bg-muted/60 [@media(pointer:coarse)]:min-h-11"
          data-testid={`relation-row-${relation.id}`}
          data-relation-id={relation.id}
          aria-label={[t('entity.drawer.relationEditor.rowLabel', { from, to, label: relation.label }), pending].filter(Boolean).join(', ')}
          title={t('entity.drawer.relationEditor.rowLabel', { from, to, label: relation.label })}
          disabled={saving}
          onClick={() => openComposer(relation)}
        >
          <span className="flex min-w-0 max-w-[54%] items-center gap-1.5">
            <span className={relation.fromId === characterId ? 'truncate text-muted-foreground' : 'truncate font-medium'}>{from}</span>
            <ArrowRight aria-hidden="true" className="size-3 text-muted-foreground" />
            <span className={relation.toId === characterId ? 'truncate text-muted-foreground' : 'truncate font-medium'}>{to}</span>
          </span>
          <span className="min-w-0 flex-1 truncate border-s border-border/70 ps-2 text-muted-foreground">{relation.label}</span>
          {pending && <span className="shrink-0 text-[0.7rem] text-muted-foreground">{pending}</span>}
          <CaretRight aria-hidden="true" className="size-3 text-muted-foreground" />
        </Button>
      </li>
    )
  }

  return (
    <Card ref={cardRef} role="region" aria-labelledby={headingId}>
      <CardHeader className="items-center">
        <CardTitle id={headingId} role="heading" aria-level={3} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
          {composer
            ? t(composer.relation ? 'entity.drawer.relationEditor.edit' : 'entity.drawer.addRelation')
            : <>{t('entity.drawer.relationsHeading')}<span role="status" className="text-xs font-normal text-muted-foreground">
              {keywords.length ? t('entity.drawer.relationEditor.matches', { total: visible.length }) : t('entity.drawer.relationEditor.total', { total: all.length })}
            </span></>}
        </CardTitle>
        <CardAction className="self-center">
          {composer ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => closeComposer(composer.relation?.id)}>
              {t('entity.drawer.relationEditor.back')}
            </Button>
          ) : (
            <Button type="button" size="sm" variant="outline" ref={addRef} disabled={saving || peers.length === 0} onClick={() => openComposer()}>
              <Plus aria-hidden="true" data-icon="inline-start" />{t('entity.drawer.addRelation')}
            </Button>
          )}
        </CardAction>
      </CardHeader>
      <CardContent>
        {composer ? (
          <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); apply() }}>
            <div className="grid gap-1.5">
              <label htmlFor={targetId} className="font-medium">{t('entity.drawer.relationTargetLabel.character')}</label>
              <Combobox.Root<{ id: string; name: string }>
                items={peers}
                value={selectedPeer}
                inputValue={peerInput}
                onInputValueChange={setPeerInput}
                itemToStringLabel={(item) => item.name}
                itemToStringValue={(item) => item.id}
                isItemEqualToValue={(item, selected) => item.id === selected.id}
                onValueChange={(selected) => {
                  setComposer({ ...composer, peerId: selected?.id ?? null })
                  setPeerInput(selected?.name ?? '')
                }}
                autoHighlight
              >
                <Combobox.Input
                  id={targetId}
                  autoFocus={!composer.relation}
                  placeholder={t('entity.drawer.relationEditor.searchCharacters')}
                  render={<Input {...NO_SUGGESTIONS} />}
                />
                <Combobox.Portal>
                  <Combobox.Positioner sideOffset={4} className="z-[70] w-(--anchor-width)">
                    <Combobox.Popup data-dl-mention-aux="" className="max-h-52 overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md outline-none">
                      <Combobox.Empty className="px-2 py-1.5 text-xs text-muted-foreground empty:hidden">
                        {t('entity.drawer.relationEditor.noCharacters')}
                      </Combobox.Empty>
                      <Combobox.List>
                        {(item: { id: string; name: string }) => (
                          <Combobox.Item key={item.id} value={item} className="cursor-default rounded-md px-2 py-1.5 text-sm data-highlighted:bg-muted">
                            {item.name}
                          </Combobox.Item>
                        )}
                      </Combobox.List>
                    </Combobox.Popup>
                  </Combobox.Positioner>
                </Combobox.Portal>
              </Combobox.Root>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor={labelId} className="font-medium">{t('entity.drawer.relationEditor.description')}</label>
              <Input id={labelId} autoFocus={!!composer.relation} value={composer.label} onChange={(event) => setComposer({ ...composer, label: event.target.value })} {...NO_SUGGESTIONS} />
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/55 p-2.5">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{t('entity.drawer.relationEditor.direction')}</p>
                <p className="wrap-break-word" aria-live="polite">{direction}</p>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setComposer({ ...composer, incoming: !composer.incoming })}>
                {t('entity.drawer.relationEditor.reverse')}
              </Button>
            </div>
            <div className="flex justify-end gap-2">
              {composer.relation && (
                <Button type="button" size="sm" variant="ghost" className="me-auto text-destructive hover:text-destructive" onClick={() => { if (composer.relation) remove(composer.relation) }}>
                  {t('entity.drawer.relationEditor.remove')}
                </Button>
              )}
              <Button size="sm" type="submit" disabled={!canApply}>{t(composer.relation ? 'entity.drawer.relationEditor.done' : 'entity.drawer.relationEditor.addToList')}</Button>
            </div>
          </form>
        ) : (
          <div className="grid gap-2">
            {(all.length > 0 || query) && (
              <InputClear
                type="search"
                aria-label={t('entity.drawer.relationEditor.searchLabel')}
                placeholder={t('entity.drawer.relationEditor.search')}
                value={query}
                className="rounded-lg"
                onChange={(value) => { setQuery(value); setRecentId(undefined) }}
                {...NO_SUGGESTIONS}
              />
            )}
            {showRecent && (
              <div className="grid gap-1.5 border-b border-border/60 pb-2">
                <p className="text-xs text-muted-foreground">{t('entity.drawer.relationEditor.recent')}</p>
                <ul>{renderRelation(recent)}</ul>
              </div>
            )}
            {visible.length > 0 ? <ul className="grid gap-1.5">{visible.map(renderRelation)}</ul> : (
              <p className="py-2 text-xs text-muted-foreground">{t(keywords.length ? 'entity.drawer.relationEditor.noMatches' : 'entity.drawer.relationEditor.empty')}</p>
            )}
            {showUndo && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span role="status">{t('entity.drawer.relationEditor.removed')}</span>
                <Button ref={undoRef} type="button" size="xs" variant="ghost" disabled={saving} onClick={undoRemove}>{t('entity.drawer.relationEditor.undo')}</Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
