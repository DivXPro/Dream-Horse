import { describe, expect, test } from 'vitest'
import type { UIMessage } from 'ai'
import { injectAgentReferences } from '@dreamloom/agent-runtime/agent/references'

function resourceParts(count: number, role = 'context') {
  return Array.from({ length: count }, (_, index) => ({
    type: 'data-resource-ref' as const,
    data: {
      role,
      groupId: `canvas:scene_${String(index + 1).padStart(3, '0')}`,
      ref: {
        v: 1 as const,
        kind: 'scene' as const,
        id: `scene_${String(index + 1).padStart(3, '0')}`,
        episodeId: 'episode_001',
        snapshot: { label: `场景 ${index + 1}` },
      },
    },
  }))
}

describe('injectAgentReferences', () => {
  test('injects a scene context resource with stable ids and only its label', () => {
    const message = {
      id: 'm1', role: 'user' as const,
      parts: [
        { type: 'text' as const, text: '调整这一场' },
        { type: 'data-resource-ref' as const, data: {
          role: 'context', groupId: 'canvas:scene_001',
          ref: { v: 1 as const, kind: 'scene' as const, id: 'scene_001', episodeId: 'episode_001', snapshot: { label: '旧码头' } },
        } },
      ],
    } as unknown as UIMessage
    const [resolved] = injectAgentReferences([message])
    const text = resolved?.parts.flatMap((part) => part.type === 'text' ? [part.text] : []).join('\n')
    expect(text).toContain('type=scene')
    expect(text).toContain('sceneId=scene_001')
    expect(text).toContain('episodeId=episode_001')
    expect(text).toContain('名称=旧码头')
    expect(text).toContain('- type=scene, sceneId=scene_001, episodeId=episode_001, 名称=旧码头')
  })

  test('ignores malformed resource context and assistant result parts', () => {
    const malformed = {
      id: 'm-malformed', role: 'user' as const,
      parts: [{ type: 'data-resource-ref', data: { role: 'context', groupId: 'g', ref: { kind: 'scene' } } }],
    } as unknown as UIMessage
    expect(injectAgentReferences([malformed])[0]?.parts).toEqual(malformed.parts)

    const assistant = {
      id: 'm-assistant', role: 'assistant' as const,
      parts: resourceParts(1, 'result'),
    } as unknown as UIMessage
    expect(injectAgentReferences([assistant])[0]?.parts).toEqual(assistant.parts)

    const userResult = {
      id: 'm-user-result', role: 'user' as const,
      parts: resourceParts(1, 'result'),
    } as unknown as UIMessage
    expect(injectAgentReferences([userResult])[0]?.parts).toEqual(userResult.parts)
  })

  test('injects at most eight valid user context resources and never trusts dramaId', () => {
    const message = {
      id: 'm-cap', role: 'user' as const,
      parts: resourceParts(9),
    } as unknown as UIMessage
    const [resolved] = injectAgentReferences([message])
    const text = resolved?.parts.flatMap((part) => part.type === 'text' ? [part.text] : []).join('\n')
    expect(text).toContain('sceneId=scene_008')
    expect(text).not.toContain('sceneId=scene_009')

    const crossTenant = {
      id: 'm-cross-tenant', role: 'user' as const,
      parts: [{ type: 'data-resource-ref', data: {
        role: 'context', groupId: 'canvas:other',
        ref: { v: 1, kind: 'drama', id: 'another-drama', dramaId: 'another-drama', snapshot: { label: '其他剧目' } },
      } }],
    } as unknown as UIMessage
    const [tenantResolved] = injectAgentReferences([crossTenant])
    const tenantText = tenantResolved?.parts.flatMap((part) => part.type === 'text' ? [part.text] : []).join('\n')
    expect(tenantText).not.toContain('dramaId=another-drama')
    expect(tenantText).toContain('type=drama')
    expect(tenantText).toContain('名称=其他剧目')
  })

  test('injects production-roll ids and label without duplicating rollId', () => {
    const message = {
      id: 'm-roll', role: 'user' as const,
      parts: [{ type: 'data-resource-ref', data: {
        role: 'context', groupId: 'production-node:proll_001',
        ref: {
          v: 1, kind: 'production-roll', id: 'proll_001', rollId: 'proll_001',
          episodeId: 'episode_001', sceneId: 'scene_001', snapshot: { label: '胶片 2' },
        },
      } }],
    } as unknown as UIMessage
    const [resolved] = injectAgentReferences([message])
    const text = resolved?.parts.flatMap((part) => part.type === 'text' ? [part.text] : []).join('\n')
    expect(text).toContain('- type=production-roll, rollId=proll_001, episodeId=episode_001, sceneId=scene_001, 名称=胶片 2')
    expect(text?.match(/rollId=proll_001/g)).toHaveLength(1)
  })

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

  test('normalizes legacy production location references to sets', () => {
    const message: UIMessage = {
      id: 'm-legacy-set',
      role: 'user',
      parts: [{ type: 'text', text: '调整这个布景' }],
      metadata: {
        references: [{
          type: 'production-node',
          nodeType: 'location',
          label: '旧码头',
          entityId: 'location_legacy',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          rollId: 'proll_001',
        }],
      },
    }

    const [resolved] = injectAgentReferences([message])
    const context = resolved?.parts.find((part) => part.type === 'text' && part.text.includes('制片画布节点'))
    expect(context).toMatchObject({ type: 'text', text: expect.stringContaining('"nodeType":"set"') })
    expect(JSON.stringify(resolved?.parts)).not.toContain('"nodeType":"location"')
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
