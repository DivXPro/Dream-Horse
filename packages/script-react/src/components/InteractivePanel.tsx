import { useContext, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Menu } from '@base-ui/react/menu'
import { Popover } from '@base-ui/react/popover'
import { Combobox } from '@base-ui/react/combobox'
import type { Editor } from '@tiptap/core'
import { useEditorState } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'
import type { BlockId, ChoiceRules, JumpTarget } from '@dreamloom/script-core'
import { InteractiveNavigationContext } from '../editor/interactive-navigation.js'
import { jumpKey, useJumpTargets } from '../editor/interactive-targets.js'
import type { JumpDestination } from '../editor/interactive-targets.js'
import { flagNames } from '../extensions/InteractiveBlockView.js'
import { tagAutoEditBlock } from '../extensions/auto-edit.js'
import { interactiveStructure, isBranchFolded, toggleBranchFold } from '../extensions/interactive-structure.js'
import { tEditor } from '../i18n/index.js'

export type InteractionPanel =
  | { kind: 'actions'; blockId: BlockId | null }
  | { kind: 'target' | 'rules'; blockId: BlockId }

type Close = (focusEditor?: boolean) => void

function JumpTargetPicker({ anchor, destinations, onSelect, close }: {
  anchor: Element
  destinations: JumpDestination[]
  onSelect: (target: JumpTarget) => void
  close: Close
}) {
  const [query, setQuery] = useState('')
  const search = query.trim().toLowerCase()
  const filtered = destinations.filter(({ label }) => label.toLowerCase().includes(search))
  return (
    <Combobox.Root<JumpDestination>
      open
      autoHighlight={search.length > 0}
      items={destinations}
      filteredItems={filtered}
      inputValue={query}
      onInputValueChange={setQuery}
      itemToStringLabel={(item) => item.label}
      isItemEqualToValue={(first, second) => first.key === second.key}
      onValueChange={(item) => { if (item) onSelect(item.target) }}
      onOpenChange={(open, details) => {
        if (!open && details.reason !== 'item-press') close(details.reason === 'escape-key')
      }}
    >
      <Combobox.Portal>
        <Combobox.Positioner anchor={anchor} align="start" sideOffset={4} className="dl-interaction-positioner">
          <Combobox.Popup className="dl-interaction-popup dl-interaction-picker" finalFocus={false}>
            <Combobox.Input
              aria-label={tEditor('interaction.target')}
              placeholder={tEditor('interaction.searchTarget')}
              className="dl-interaction-input"
            />
            <Combobox.Empty className="dl-interaction-muted">{tEditor('combobox.noMatch')}</Combobox.Empty>
            <Combobox.List className="dl-interaction-results">
              {(destination: JumpDestination) => (
                <Combobox.Item key={destination.key} value={destination} className="dl-interaction-menu-item">
                  {destination.label}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}

function ChoiceRulesPanel({ anchor, rules, save, close }: {
  anchor: Element
  rules: ChoiceRules
  save: (rules: ChoiceRules) => void
  close: Close
}) {
  const flagFields = [
    ['requireTrue', rules.conditions, true],
    ['requireFalse', rules.conditions, false],
    ['setTrue', rules.effects, true],
    ['setFalse', rules.effects, false],
  ] as const
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const names = (field: string) => String(data.get(field) ?? '').split(/[,，]/).map((name) => name.trim()).filter(Boolean)
    const flags = (positive: string, negative: string) => Object.fromEntries([
      ...names(positive).map((name) => [name, true]),
      ...names(negative).map((name) => [name, false]),
    ])
    save({
      once: data.has('once'),
      fallback: data.has('fallback'),
      conditions: flags('requireTrue', 'requireFalse'),
      effects: flags('setTrue', 'setFalse'),
    })
  }
  return (
    <Popover.Root open modal="trap-focus" onOpenChange={(open, details) => {
      if (!open) close(details.reason === 'escape-key' || details.reason === 'close-press')
    }}>
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} align="start" sideOffset={4} className="dl-interaction-positioner">
          <Popover.Popup className="dl-interaction-popup dl-interaction-rules" finalFocus={false}>
            <Popover.Title>{tEditor('interaction.rules')}</Popover.Title>
            <form onSubmit={submit}>
              <label className="dl-interaction-check">
                <input type="checkbox" name="once" defaultChecked={rules.once} />
                {tEditor('interaction.once')}
              </label>
              <label className="dl-interaction-check">
                <input type="checkbox" name="fallback" defaultChecked={rules.fallback} />
                {tEditor('interaction.fallback')}
              </label>
              {flagFields.map(([field, flags, value]) => (
                <label key={field} className="dl-interaction-field">
                  {tEditor(`interaction.${field}`)}
                  <input type="text" name={field} className="dl-interaction-input" defaultValue={flagNames(flags, value)} placeholder={tEditor('interaction.flagPlaceholder')} />
                </label>
              ))}
              <div className="dl-interaction-form-actions">
                <Popover.Close className="dl-interaction-menu-item">{tEditor('interaction.cancel')}</Popover.Close>
                <button type="submit" className="dl-interaction-menu-item">{tEditor('interaction.done')}</button>
              </div>
            </form>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function InteractivePanel({ editor, panel, setPanel, close, editable }: {
  editor: Editor
  panel: InteractionPanel
  setPanel: (panel: InteractionPanel) => void
  close: Close
  editable: boolean
}) {
  const navigation = useContext(InteractiveNavigationContext)
  const doc = useEditorState({ editor, selector: ({ editor }) => editor.state.doc, equalityFn: Object.is })
  const { byId, rows, options, groups, invalid } = interactiveStructure(doc)
  const { blockId } = panel
  const index = blockId ? byId.get(blockId) : undefined
  const row = index === undefined ? undefined : rows[index]
  const targets = useJumpTargets(editor, panel.kind === 'target' || row?.node.type.name === 'jump')
  const selectionRow = rows[editor.state.selection.$from.index(0)]
  const anchor = editor.view.nodeDOM(row?.pos ?? selectionRow?.pos ?? 0)
  const element = anchor instanceof Element ? anchor : editor.view.dom
  const target = row?.node.attrs.target as JumpTarget | null | undefined
  const destination = target ? targets?.byKey.get(jumpKey(target)) : undefined
  const canFollow = navigation && destination && (navigation.canNavigateAcrossEpisodes || destination.episodeId === navigation.episodeId)

  useEffect(() => {
    if (blockId && !row) close(false)
  }, [blockId, row, close])

  if (panel.kind === 'target' && row?.node.type.name === 'jump' && editable) {
    return <JumpTargetPicker
      anchor={element}
      destinations={targets?.destinations.filter((item) => navigation?.canNavigateAcrossEpisodes || item.episodeId === navigation?.episodeId) ?? []}
      onSelect={(next) => {
        editor.commands.setJumpTarget(panel.blockId, next)
        close()
      }}
      close={close}
    />
  }
  if (panel.kind === 'rules' && row?.node.type.name === 'choiceOption' && editable) {
    return <ChoiceRulesPanel anchor={element} rules={row.node.attrs as ChoiceRules} save={(rules) => {
      editor.commands.setChoiceRules(panel.blockId, rules)
      close()
    }} close={close} />
  }
  if (panel.kind !== 'actions') return null

  const actions: { label: string; run: () => void; destructive: boolean }[] = []
  const add = (label: string, run: () => void, { keepOpen = false, destructive = false } = {}) => {
    actions.push({ label, run: keepOpen ? run : () => { close(false); run() }, destructive })
  }
  let removeLabel: string | undefined
  if (blockId && row) {
    const group = groups.get(blockId)
    const option = options.get(blockId)
    const type = row.node.type.name
    if (canFollow) {
      add(tEditor('interaction.follow'), () => navigation.follow(destination, { episodeId: navigation.episodeId, blockId }))
    }
    if (group || option) {
      add(tEditor(isBranchFolded(editor, blockId) ? 'interaction.expand' : 'interaction.collapse'), () => {
        toggleBranchFold(editor, blockId)
        editor.view.focus()
      })
    }
    if (type === 'choiceGroup' && navigation?.viewInPlaytest) {
      add(tEditor('playtest.viewGroup'), () => navigation.viewInPlaytest?.({ episodeId: navigation.episodeId, blockId }))
    }
    if (editable && type === 'jump') add(tEditor('interaction.target'), () => setPanel({ kind: 'target', blockId }), { keepOpen: true })
    if (editable && group) {
      add(tEditor('interaction.addOption'), () => editor.chain().addChoiceOption(blockId).focus().run())
      add(tEditor('interaction.duplicate'), () => editor.chain().duplicateChoiceGroup(blockId).focus().run())
    }
    if (editable && type === 'choiceOption') {
      add(tEditor('interaction.rules'), () => setPanel({ kind: 'rules', blockId }), { keepOpen: true })
      const siblings = option ? groups.get(option.groupId)?.options ?? [] : []
      const order = option ? siblings.indexOf(option) : -1
      if (order > 0) add(tEditor('interaction.moveUp'), () => editor.chain().moveChoiceOption(blockId, -1).focus().run())
      if (order >= 0 && order < siblings.length - 1) add(tEditor('interaction.moveDown'), () => editor.chain().moveChoiceOption(blockId, 1).focus().run())
    }
    const canRemove = type === 'choiceJoin' ? index !== undefined && invalid.has(index) : true
    if (editable && canRemove && type !== 'sceneHeading') {
      const label = type === 'choiceGroup' ? 'removeGroup' : type === 'choiceOption' ? 'removeOption' : 'remove'
      removeLabel = tEditor(`interaction.${label}`)
    }
    if (editable && type === 'sceneHeading') {
      add(tEditor('interaction.editScene'), () => {
        editor.view.focus()
        const tr = editor.state.tr
        tr.setSelection(TextSelection.create(tr.doc, row.pos + 1))
        tagAutoEditBlock(tr, blockId)
        editor.view.dispatch(tr)
      })
    }
  }
  if (navigation?.back) add(tEditor('interaction.back'), navigation.back)
  if (blockId && removeLabel) {
    add(removeLabel, () => editor.chain().removeInteractiveBlock(blockId).focus().run(), { destructive: true })
  }
  if (!actions.length) return null
  return (
    <Menu.Root open modal={false} onOpenChange={(open, details) => {
      if (!open) close(details.reason === 'escape-key')
    }}>
      <Menu.Portal>
        <Menu.Positioner anchor={element} align="start" sideOffset={4} className="dl-interaction-positioner">
          <Menu.Popup className="dl-interaction-popup" aria-label={tEditor('interaction.commands')} finalFocus={false}>
            {actions.map(({ label, run, destructive }) => (
              <Menu.Item
                key={label}
                className="dl-interaction-menu-item"
                data-destructive={destructive ? '' : undefined}
                closeOnClick={false}
                onClick={run}
              >
                {label}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
