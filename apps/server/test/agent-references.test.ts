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
})
