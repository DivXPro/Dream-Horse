import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { ArrowsClockwise, ArrowUUpLeft, Check, CircleNotch, X } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { updateBlockTextRanges } from '@dreamloom/script-core'
import type { BlockId, EpisodeId, SceneId, ScriptNode } from '@dreamloom/script-core'
import { measureSelectionRect, readSelection } from '@dreamloom/script-react'
import type { BlockChangeSet, ScriptEditorProps, SelectionSnapshot } from '@dreamloom/script-react'
import { normalizeRewriteFragment, requestRewrite, spliceSelection } from '../agent/history/rewrite-client.js'
import { openAgentPanel } from '../agent/prompt-request.js'
import { attachSelectionContext } from '../agent/selection-context.js'
import { buildSelectionReference } from '../agent/selection-prompt.js'
import { useTranslation } from '../i18n/index.js'
import { useAppRuntime } from '../runtime.js'
import { SelectionPromptComposer } from './SelectionPromptComposer.js'
import { buildRewriteContext } from './script-rewrite-context.js'

type RewriteTarget = {
  blockId: BlockId
  blockType: ScriptNode['type']
  from: number
  to: number
  original: string
}

type RewriteReplacement = RewriteTarget & { text: string }

type PendingRewrite = {
  snapshot: SelectionSnapshot
  instruction: string
  replacements: RewriteReplacement[] | null
}

const ignoreExit = () => {}

const formatBlocks = new Set<ScriptNode['type']>([
  'sceneHeading', 'characterCue', 'transition', 'choiceJoin', 'jump',
])

function RewriteGate({
  editorRef,
  snapshot,
  reviewing,
  onDiscard,
  onApply,
}: {
  editorRef: RefObject<Editor | null>
  snapshot: SelectionSnapshot
  reviewing: boolean
  onDiscard: () => void
  onApply: () => void
}) {
  const { t } = useTranslation()
  const gateRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ top: number; left: number; width: number }>()

  useLayoutEffect(() => {
    const editor = editorRef.current
    if (!editor || editor.isDestroyed) return
    const paper = editor.view.dom.closest<HTMLElement>('.dl-paper')
    const measure = () => {
      if (editor.isDestroyed) return
      const paperRect = paper?.getBoundingClientRect()
      const viewportWidth = window.innerWidth || 1024
      const paperWidth = paperRect && paperRect.width > 0 ? paperRect.width : viewportWidth
      const width = Math.max(1, Math.min(520, viewportWidth - 16, paperWidth - 16))
      const paperCenter = paperRect && paperRect.width > 0
        ? paperRect.left + paperRect.width / 2
        : viewportWidth / 2
      const left = Math.max(8, Math.min(paperCenter - width / 2, viewportWidth - width - 8))
      const selectionRect = measureSelectionRect(editor.view) ?? snapshot.rect
      const top = Math.max(8, selectionRect.top - (gateRef.current?.offsetHeight || 64) - 12)
      setPosition((current) => current && current.top === top && current.left === left && current.width === width
        ? current
        : { top, left, width })
    }
    measure()
    window.addEventListener('scroll', measure, true)
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    if (paper) observer?.observe(paper)
    if (gateRef.current) observer?.observe(gateRef.current)
    return () => {
      window.removeEventListener('scroll', measure, true)
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [editorRef, reviewing, snapshot])

  const dismissLabel = t(reviewing ? 'script.ai.discard' : 'script.ai.cancel')
  const applyLabel = t('script.ai.apply')
  return (
    <div
      ref={gateRef}
      data-testid="dl-rewrite-gate-anchor"
      className="dl-rewrite-gate-anchor"
      style={position ?? { visibility: 'hidden' }}
    >
      <div
        data-testid="dl-rewrite-gate"
        data-phase={reviewing ? 'review' : 'streaming'}
        className="dl-change-bar dl-rewrite-gate"
        role="status"
        aria-live="polite"
        aria-busy={!reviewing || undefined}
      >
        <span aria-hidden className="dl-change-icon">
          {reviewing ? <ArrowsClockwise className="size-4" /> : <CircleNotch className="size-4" />}
        </span>
        <div className="dl-change-copy">
          <p className="dl-change-title">{t(reviewing ? 'script.ai.review' : 'script.ai.processing')}</p>
          <p className="dl-change-hint">{t(reviewing ? 'script.ai.reviewHint' : 'script.ai.processingHint')}</p>
        </div>
        <div className="dl-change-actions">
          <button
            type="button"
            data-testid={reviewing ? 'dl-rewrite-discard' : 'dl-rewrite-cancel'}
            className="dl-change-action dl-change-action-undo"
            aria-label={dismissLabel}
            title={dismissLabel}
            onClick={onDiscard}
          >
            {reviewing ? <ArrowUUpLeft /> : <X />}
          </button>
          {reviewing && (
            <button
              type="button"
              data-testid="dl-rewrite-apply"
              className="dl-change-action dl-change-action-apply"
              aria-label={applyLabel}
              title={applyLabel}
              onClick={onApply}
            >
              <Check />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export function useSelectionRewrite({
  editorRef,
  episodeId,
  sceneId,
  enabled,
  onOpenAgent,
  onStart,
  onApplied,
}: {
  editorRef: RefObject<Editor | null>
  episodeId: EpisodeId
  sceneId?: SceneId
  enabled: boolean
  onOpenAgent?: () => void
  onStart?: () => void
  onApplied?: (changes: BlockChangeSet[]) => void
}) {
  const { session, entityStore, agent, history } = useAppRuntime()
  const { t, i18n } = useTranslation()
  const requestRef = useRef<AbortController | null>(null)
  const [customEdit, setCustomEdit] = useState<SelectionSnapshot | null>(null)
  const [pending, setPending] = useState<PendingRewrite | null>(null)

  const discard = useCallback(() => {
    requestRef.current?.abort()
    requestRef.current = null
    setPending(null)
  }, [])

  useLayoutEffect(() => {
    discard()
    setCustomEdit(null)
    return () => requestRef.current?.abort()
  }, [discard, enabled, episodeId, sceneId, session])

  useEffect(() => {
    if (!pending) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      discard()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [discard, pending])

  const onSelectionAction = useCallback<NonNullable<ScriptEditorProps['onSelectionAction']>>(
    async (snapshot, action, tone, customInstruction) => {
      if (!enabled) return
      if (action === 'sendToAgent') {
        attachSelectionContext(buildSelectionReference(snapshot, episodeId))
        onOpenAgent?.()
        openAgentPanel()
        return
      }
      const instruction = action === 'custom'
        ? customInstruction?.trim()
        : tone ? t(`script.ai.tone.${tone}`) : t(`script.ai.${action}`)
      if (!instruction) {
        setCustomEdit(snapshot)
        return
      }

      setCustomEdit(null)
      const editor = editorRef.current
      if (!editor || editor.isDestroyed || !agent) return
      const live = readSelection(editor.view, Infinity)
      if (!live || live.blockId !== snapshot.blockId || live.from !== snapshot.from ||
        live.to !== snapshot.to || live.text !== snapshot.text) {
        toast.error(t('script.ai.stale'))
        return
      }
      const targets: RewriteTarget[] = []
      const blocks = new Map(session.getEpisodeBlocks(episodeId).map((block) => [block.blockId, block]))
      for (const { blockId, from, to } of live.anchors) {
        const block = blocks.get(blockId as BlockId)
        if (!block || formatBlocks.has(block.type) || !block.text.slice(from, to).trim()) continue
        targets.push({ blockId: block.blockId, blockType: block.type, from, to, original: block.text })
      }
      if (targets.length === 0) {
        toast.info(t('script.ai.selectProse'))
        return
      }

      discard()
      const controller = new AbortController()
      requestRef.current = controller
      const { signal } = controller
      onStart?.()
      setPending({ snapshot, instruction, replacements: null })

      const onTransaction = ({ transaction }: { transaction: Transaction }) => {
        if (transaction.docChanged) discard()
      }
      const stopWatching = () => editor.off('transaction', onTransaction)
      editor.on('transaction', onTransaction)
      signal.addEventListener('abort', stopWatching, { once: true })
      try {
        const replacements: RewriteReplacement[] = []
        for (const target of targets) {
          const { blockId, blockType, from, to, original } = target
          const prefix = original.slice(0, from)
          const suffix = original.slice(to)
          let generated = ''
          for await (const chunk of requestRewrite({
            agent,
            dramaId: session.dramaId,
            action,
            instruction,
            locale: i18n.language,
            selection: { text: original.slice(from, to), blockType, prefix, suffix },
            context: buildRewriteContext({ session, dictionary: entityStore, episodeId, blockId }),
            signal,
          })) {
            if (signal.aborted || editor.isDestroyed) return
            generated += chunk
          }
          if (signal.aborted || editor.isDestroyed) return
          const text = normalizeRewriteFragment(generated, { prefix, suffix })
          if (!text) throw new Error('Rewrite returned no replacement text')
          replacements.push({ ...target, text })
        }
        setPending({ snapshot, instruction, replacements })
      } catch (error) {
        if (!signal.aborted && (error as Error | null)?.name !== 'AbortError') {
          toast.error(t('script.ai.failed'))
        }
        if (!signal.aborted) setPending(null)
      } finally {
        stopWatching()
        if (requestRef.current === controller) requestRef.current = null
      }
    },
    [agent, discard, editorRef, enabled, entityStore, episodeId, i18n.language, onOpenAgent, onStart, session, t],
  )

  const changes = useMemo<BlockChangeSet[]>(() =>
    pending?.replacements?.flatMap(({ blockId, from, to, original, text }) => {
      const afterText = spliceSelection(original, from, to, text)
      return afterText === original ? [] : [{ blockId, kind: 'update', beforeText: original, afterText }]
    }) ?? [],
  [pending?.replacements])

  const diff = useMemo<ScriptEditorProps['diff']>(() => pending
    ? { changes, onExit: ignoreExit, dismissible: false, mode: 'proposal' }
    : undefined,
  [changes, pending])

  const apply = () => {
    if (!pending?.replacements) return
    const { replacements, instruction } = pending
    setPending(null)
    const sceneBlocks = sceneId
      ? new Set(session.getSceneProjection(entityStore, sceneId)?.blockIds)
      : null
    if (replacements.some(({ blockId, blockType, original }) =>
      (sceneBlocks && !sceneBlocks.has(blockId)) ||
      session.getBlockEpisode(blockId) !== episodeId ||
      session.getBlockNodeName(blockId) !== blockType ||
      session.getBlockText(blockId) !== original
    )) {
      toast.error(t('script.ai.stale'))
      return
    }
    const edits = replacements.filter(({ original, from, to, text }) => original.slice(from, to) !== text)
    if (edits.length === 0) return

    history?.beginAgentTurn({ source: 'quick-action', instruction, toolName: 'script_rewrite' })
    try {
      const result = updateBlockTextRanges(session, edits)
      if (result.ok) onApplied?.(changes)
      else toast.error(t('script.ai.failed'))
    } finally {
      void history?.endAgentTurn()
    }
  }

  const overlay = pending ? (
    <RewriteGate editorRef={editorRef} snapshot={pending.snapshot}
      reviewing={pending.replacements !== null} onDiscard={discard} onApply={apply} />
  ) : customEdit ? (
    <SelectionPromptComposer snapshot={customEdit}
      onSubmit={(instruction) => {
        if (instruction.trim()) void onSelectionAction(customEdit, 'custom', undefined, instruction)
      }}
      onClose={() => setCustomEdit(null)} />
  ) : null

  return { diff, overlay, customEdit, onSelectionAction }
}
