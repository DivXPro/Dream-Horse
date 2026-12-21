import { useEffect, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { displayBlockText } from '@dreamloom/script-core'
import type { BlockId, DramaSession, EntityDictionary, EpisodeId, JumpTarget } from '@dreamloom/script-core'
import { getScriptLanguage, tEditor, useScriptLanguage } from '../i18n/index.js'

export type JumpDestination = {
  key: string
  target: JumpTarget
  label: string
  blockId: BlockId
  episodeId: EpisodeId
}

type TargetIndex = {
  revision: string
  dictionary: EntityDictionary | undefined
  destinations: JumpDestination[]
  byKey: Map<string, JumpDestination>
}

const targetIndexes = new WeakMap<DramaSession, TargetIndex>()

export function jumpKey(target: JumpTarget): string {
  return `${target.kind}:${target.id}`
}

function jumpTargetIndex(session: DramaSession, dictionary?: EntityDictionary): TargetIndex {
  const revision = `${getScriptLanguage()} ${JSON.stringify(session.getFrontier())}`
  const cached = targetIndexes.get(session)
  if (cached?.revision === revision && cached.dictionary === dictionary) return cached
  const byKey: TargetIndex['byKey'] = new Map()
  const destinations: JumpDestination[] = []
  const episodeIds = session.getEpisodeIds()
  for (const episodeId of episodeIds) {
    const groupLabels = new Map<BlockId, string>()
    let sceneNumber = 0
    for (const block of session.getEpisodeBlocks(episodeId)) {
      if (!block.blockId || block.type === 'choiceOption' || block.type === 'jump') continue
      const text = dictionary ? displayBlockText(block, dictionary) : block.text
      let target: JumpTarget = { kind: 'block', id: block.blockId }
      let label = text.trim().replace(/\s+/g, ' ').slice(0, 64)
      if (block.type === 'sceneHeading') {
        sceneNumber += 1
        target = { kind: 'scene', id: block.sceneId }
        label = tEditor('interaction.sceneTarget')(
          sceneNumber, (block.setId && dictionary?.getSet(block.setId)?.name) || label || block.timeOfDay,
        ).replace(/\s*·\s*$/, '')
      } else if (block.type === 'choiceGroup' || block.type === 'choiceJoin' || block.type === 'interactiveEnd') {
        const kind = tEditor(`interaction.${block.type}`)
        if (block.type === 'choiceGroup') groupLabels.set(block.blockId, label)
        if (block.type === 'choiceJoin') label = groupLabels.get(block.groupId) ?? ''
        label = label ? `${kind} · ${label}` : kind
      }
      const key = jumpKey(target)
      const destination = { key, target, label, blockId: block.blockId, episodeId }
      if (label) {
        const title = episodeIds.length > 1 ? session.getEpisodeTitle(episodeId) : undefined
        destinations.push(title ? { ...destination, label: `${label} · ${title}` } : destination)
      }
      byKey.set(key, destination)
      if (block.type === 'sceneHeading') {
        byKey.set(jumpKey({ kind: 'block', id: block.blockId }), destination)
      }
    }
  }
  const index = { revision, dictionary, destinations, byKey }
  targetIndexes.set(session, index)
  return index
}

export function useJumpTargets(editor: Editor, enabled = true) {
  useScriptLanguage()
  const { scriptSessionBridge } = editor.extensionStorage as unknown as {
    scriptSessionBridge?: { session: DramaSession; dictionary?: EntityDictionary }
  }
  const { session, dictionary } = scriptSessionBridge ?? {}
  const [, refresh] = useState(0)
  useEffect(() => {
    if (!enabled || !session) return
    const update = () => refresh((value) => value + 1)
    const unsubscribeSession = session.subscribe(update)
    const unsubscribeDictionary = dictionary?.subscribe(() => {
      targetIndexes.delete(session)
      update()
    })
    return () => {
      unsubscribeSession()
      unsubscribeDictionary?.()
      targetIndexes.delete(session)
    }
  }, [enabled, session, dictionary])
  return enabled && session ? jumpTargetIndex(session, dictionary) : undefined
}
