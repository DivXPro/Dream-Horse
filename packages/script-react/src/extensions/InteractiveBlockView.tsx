import { useContext } from 'react'
import { NodeViewContent, NodeViewWrapper, useEditorState } from '@tiptap/react'
import type { NodeViewProps } from '@tiptap/react'
import type { BlockId, ChoiceRules, InteractiveBlockType, JumpTarget } from '@dreamloom/script-core'
import { InteractiveNavigationContext } from '../editor/interactive-navigation.js'
import { jumpKey, useJumpTargets } from '../editor/interactive-targets.js'
import { locateBlock } from '../editor/locate-scene.js'
import { tEditor, useScriptLanguage } from '../i18n/index.js'
import { interactiveKey, interactiveStructure } from './interactive-structure.js'

const domType: Record<InteractiveBlockType, string> = {
  choiceGroup: 'choice-group',
  choiceOption: 'choice-option',
  choiceJoin: 'choice-join',
  jump: 'jump',
  interactiveEnd: 'interactive-end',
}

function JumpText({ editor, node }: NodeViewProps) {
  const navigation = useContext(InteractiveNavigationContext)
  const targets = useJumpTargets(editor)
  const blockId = node.attrs.blockId as BlockId
  const target = node.attrs.target as JumpTarget | null
  const destination = target ? targets?.byKey.get(jumpKey(target)) : undefined
  const label = destination
    ? destination.label || tEditor('interaction.unnamedTarget')
    : tEditor(target ? 'interaction.missingTarget' : 'interaction.selectTarget')
  if (!destination || (navigation && destination.episodeId !== navigation.episodeId && !navigation.canNavigateAcrossEpisodes)) {
    return <span className="dl-interaction-muted">{label}</span>
  }
  return (
    <button
      type="button"
      tabIndex={-1}
      className="dl-interaction-link"
      aria-label={`${tEditor('interaction.follow')} · ${label}`}
      onClick={() => {
        if (navigation) navigation.follow(destination, { episodeId: navigation.episodeId, blockId })
        else locateBlock(editor, destination.blockId)
      }}
    >
      {label}
    </button>
  )
}

export function flagNames(flags: Record<string, boolean>, value: boolean): string {
  return Object.keys(flags).filter((name) => flags[name] === value).join(', ')
}

function ChoiceRuleSummary({ rules }: { rules: ChoiceRules }) {
  const terms = [
    rules.once ? tEditor('interaction.once') : '',
    rules.fallback ? tEditor('interaction.fallback') : '',
    ...([
      ['requireTrue', flagNames(rules.conditions, true)],
      ['requireFalse', flagNames(rules.conditions, false)],
      ['setTrue', flagNames(rules.effects, true)],
      ['setFalse', flagNames(rules.effects, false)],
    ] as const).map(([key, names]) => names ? `${tEditor(`interaction.${key}`)} ${names}` : ''),
  ].filter(Boolean)
  return terms.length > 0 ? (
    <div className="dl-interaction-rule-summary dl-interaction-muted" contentEditable={false}>{terms.join(' · ')}</div>
  ) : null
}

export function InteractiveBlockView(props: NodeViewProps) {
  const { editor, node } = props
  useScriptLanguage()
  const type = node.type.name as InteractiveBlockType
  const blockId = node.attrs.blockId as BlockId
  const { folded, invalid } = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const structure = interactiveStructure(current.state.doc)
      const index = structure.byId.get(blockId)
      return {
        folded: interactiveKey.getState(current.state)?.folded.has(blockId) ?? false,
        invalid: index !== undefined && structure.invalid.has(index),
      }
    },
  })
  const hasText = type !== 'jump' && type !== 'choiceJoin'
  const marker = type === 'choiceGroup' ? tEditor('interaction.choiceMarker')
    : type === 'choiceOption' ? '·'
      : type === 'jump' ? '→'
        : tEditor(`interaction.${type}`)
  const placeholder = tEditor(type === 'choiceGroup' ? 'interaction.prompt'
    : type === 'choiceOption' ? 'interaction.optionText' : 'interaction.endingText')
  return (
    <NodeViewWrapper
      className="dl-interaction-row"
      data-block-type={domType[type]}
      data-block-id={blockId}
      data-branch-folded={folded || undefined}
      contentEditable={hasText ? undefined : false}
    >
      <span className="dl-interaction-marker" contentEditable={false}>{marker}</span>
      {type === 'jump' && <JumpText {...props} />}
      {hasText && (
        <div className="dl-interaction-label" data-placeholder={node.content.size === 0 ? placeholder : undefined}>
          <NodeViewContent />
        </div>
      )}
      {type === 'choiceOption' && <ChoiceRuleSummary rules={node.attrs as ChoiceRules} />}
      {folded && <span className="dl-interaction-muted dl-interaction-note" contentEditable={false} title={tEditor('interaction.expand')}>…</span>}
      {invalid && <span className="dl-interaction-warning dl-interaction-note" contentEditable={false}>{tEditor('interaction.incomplete')}</span>}
    </NodeViewWrapper>
  )
}
