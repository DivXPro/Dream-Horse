import { describe, expect, it } from 'vitest'
import type { CharacterId } from '../src/index.js'
import { parseMentionMarkers } from '../src/index.js'

const characters = [
  { id: 'character_001' as CharacterId, name: '老周' },
  { id: 'character_002' as CharacterId, name: '老周头' },
  { id: 'character_003' as CharacterId, name: '阿珍' },
]

describe('parseMentionMarkers', () => {
  it('strips a matched marker into a zero-width mention at its offset', () => {
    const out = parseMentionMarkers('@老周 提灯穿过集装箱迷宫', characters)
    expect(out.text).toBe(' 提灯穿过集装箱迷宫')
    expect(out.mentions).toEqual([{ characterId: 'character_001', index: 0 }])
    expect(out.unknownNames).toEqual([])
  })

  it('matches the longest name first when names overlap', () => {
    const out = parseMentionMarkers('@老周头 回头瞪了一眼', characters)
    expect(out.mentions).toEqual([{ characterId: 'character_002', index: 0 }])
    expect(out.text).toBe(' 回头瞪了一眼')
  })

  it('handles multiple mentions and mid-text offsets (UTF-16)', () => {
    const out = parseMentionMarkers('灯下,@老周 把地图推给@阿珍,谁也没说话', characters)
    expect(out.text).toBe('灯下, 把地图推给,谁也没说话')
    expect(out.mentions).toEqual([
      { characterId: 'character_001', index: 3 },
      { characterId: 'character_003', index: 9 },
    ])
  })

  it('reports unmatched names and keeps them literal', () => {
    const out = parseMentionMarkers('@无名氏 推门而入,@老周 抬头', characters)
    expect(out.unknownNames).toEqual(['无名氏'])
    // 未匹配的标记原样保留,匹配的照常解析。
    expect(out.text).toBe('@无名氏 推门而入, 抬头')
    expect(out.mentions).toEqual([{ characterId: 'character_001', index: 10 }])
  })

  it('passes text without markers through untouched', () => {
    const out = parseMentionMarkers('码头全景,雾中吊机剪影', characters)
    expect(out).toEqual({ text: '码头全景,雾中吊机剪影', mentions: [], unknownNames: [] })
  })

  it('a trailing @ with no name is not reported as unknown', () => {
    const out = parseMentionMarkers('镜头停在门口 @', characters)
    expect(out.text).toBe('镜头停在门口 @')
    expect(out.unknownNames).toEqual([])
  })
})
