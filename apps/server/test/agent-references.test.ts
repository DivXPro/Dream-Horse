import { describe, expect, test } from 'vitest'
import type { UIMessage } from 'ai'
import { injectAgentReferences } from '../src/agent/references.js'

describe('injectAgentReferences', () => {
  test('preserves production image-node references in model context', () => {
    const message: UIMessage = {
      id: 'm1',
      role: 'user',
      parts: [{ type: 'text', text: '让参考图更亮一些' }],
      metadata: {
        references: [{
          type: 'production-node',
          nodeType: 'image',
          label: '图片节点',
          entityId: 'pimage_1',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          rollId: 'proll_001',
        }],
      },
    }

    const [resolved] = injectAgentReferences([message])

    expect(JSON.stringify(resolved?.parts)).toContain('图片节点')
    expect(JSON.stringify(resolved?.parts)).toContain('pimage_1')
  })

  test('turns a selection data part into one explicit anchor line', () => {
    const message: UIMessage = {
      id: 'm2',
      role: 'user',
      parts: [
        { type: 'text', text: '让这句话更克制\n\n选中内容:\n「雨水」' },
        {
          type: 'data-selection',
          data: {
            episodeId: 'episode_001',
            anchors: [{ blockId: 'block_002', from: 0, to: 2 }],
            preview: '雨水',
          },
        },
      ],
    }

    const [resolved] = injectAgentReferences([message])
    const text = resolved?.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')

    expect(text).toContain('选区引用: episodeId=episode_001, blockId=block_002, chars 0-2, 原文「雨水」')
  })

  test('does not invent an anchor line for a malformed selection part', () => {
    const message: UIMessage = {
      id: 'm3',
      role: 'user',
      parts: [
        { type: 'text', text: '继续' },
        { type: 'data-selection', data: { episodeId: 'episode_001' } },
      ],
    }

    const [resolved] = injectAgentReferences([message])

    expect(resolved?.parts).toEqual(message.parts)
  })
})
