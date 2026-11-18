import { describe, expect, test } from 'vitest'
import type { UIMessage } from 'ai'
import { injectAgentReferences } from '../src/agent/references.js'

describe('injectAgentReferences', () => {
  test('keeps pasted text attached to its user turn for the model', () => {
    const message: UIMessage = {
      id: 'm-pasted',
      role: 'user',
      parts: [
        { type: 'text', text: '请总结这份材料' },
        { type: 'data-pasted-text', data: { name: 'pasted-text.txt', text: '第一章\n雨落下来。' } },
      ],
    }

    const [resolved] = injectAgentReferences([message])
    const text = resolved?.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')

    expect(text).toContain('[本条消息附带的粘贴文本: pasted-text.txt]')
    expect(text).toContain('第一章\n雨落下来。')
    expect(resolved?.parts).toContainEqual(message.parts[1])
  })

  test('ignores malformed pasted text data', () => {
    const message: UIMessage = {
      id: 'm-invalid-pasted',
      role: 'user',
      parts: [{ type: 'data-pasted-text', data: { name: 'pasted-text.txt', text: 42 } }],
    }
    expect(injectAgentReferences([message])[0]?.parts).toEqual(message.parts)
  })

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

  test('keeps the anchor line when the preview is over the length cap', () => {
    const message: UIMessage = {
      id: 'm-long',
      role: 'user',
      parts: [
        { type: 'text', text: '收紧这一段' },
        {
          type: 'data-selection',
          data: {
            episodeId: 'episode_001',
            anchors: [
              { blockId: 'block_002', from: 0, to: 2 },
              { blockId: 'block_003', from: 0, to: 5 },
            ],
            preview: '雨'.repeat(6000),
          },
        },
      ],
    }

    // 只看注入给模型的那几段文本;原始 data part 仍按原样留在消息里(持久化用)。
    const anchorText = (injectAgentReferences([message])[0]?.parts ?? [])
      .flatMap((part) => (part.type === 'text' ? [part.text] : []))
      .join('\n')

    expect(anchorText).toContain('blockId=block_002, chars 0-2')
    expect(anchorText).toContain('blockId=block_003, chars 0-5')
    // 预览截断到上限,不会把整条消息撑爆。
    expect(anchorText).toContain('雨'.repeat(4000))
    expect(anchorText).not.toContain('雨'.repeat(4001))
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
    expect(text).toContain('update_block_range')
    expect(text).toContain('不要用 update_block 改写整块')
  })

  test('keeps the anchor line when the payload also carries the block type', () => {
    const message: UIMessage = {
      id: 'm2-block-type',
      role: 'user',
      parts: [
        { type: 'text', text: '让这句话更克制' },
        {
          type: 'data-selection',
          data: {
            episodeId: 'episode_001',
            // web 侧新增的头字段:schema 不认它,但不能因此丢掉整条锚点。
            blockType: 'dialogue',
            anchors: [{ blockId: 'block_004', from: 0, to: 5 }],
            preview: '我被跟踪了。',
          },
        },
      ],
    }

    const [resolved] = injectAgentReferences([message])
    const text = resolved?.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')

    expect(text).toContain('选区引用: episodeId=episode_001, blockId=block_004, chars 0-5, 原文「我被跟踪了。」')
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
