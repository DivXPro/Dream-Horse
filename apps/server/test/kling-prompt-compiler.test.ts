import { describe, expect, test } from 'vitest'
import { compileKlingPrompt } from '../src/videogen/prompt/klingCompiler.js'

const images = [{ id: 'img_1', label: '角色「林晚」造型图', purpose: '服装', scope: '全片' }]
const videos = [{ id: 'vid_1', label: '参考视频 1', role: 'feature' as const }]

describe('compileKlingPrompt', () => {
  test('assigns element/image/video ids and numeric voice slots', () => {
    const compiled = compileKlingPrompt({
      prompt: '林晚走进码头,「你终于来了」。音色「林晚」。',
      elements: [{ id: 'el_1', name: '林晚', label: '主体「林晚」' }],
      images,
      videos,
      voices: [{ id: 'vc_1', label: '音色「林晚」', speakerName: '林晚' }],
    })
    expect(compiled.prompt).toContain('@element_1走进码头')
    expect(compiled.prompt.split('\n\n参考素材:')[0]).toContain('@1')
    expect(compiled.prompt).toContain(
      '@element_1=主体「林晚」(用途:人物身份与外观;作用范围:全片)',
    )
    expect(compiled.prompt).toContain('@image_1=角色「林晚」造型图(用途:服装;作用范围:全片)')
    expect(compiled.prompt).toContain('@video_1=参考视频 1')
    expect(compiled.prompt).not.toContain('@voice_')
    expect(compiled.elements).toEqual([
      {
        index: 1,
        id: 'el_1',
        label: '主体「林晚」',
        purpose: '人物身份与外观',
        scope: '全片',
      },
    ])
    expect(compiled.voices).toEqual([{ slot: '1', id: 'vc_1', label: '音色「林晚」' }])
  })

  test('replaces longest names first so substrings do not win', () => {
    const compiled = compileKlingPrompt({
      prompt: '林晚秋和林晚同时出现',
      elements: [
        { id: 'el_short', name: '林晚' },
        { id: 'el_long', name: '林晚秋' },
      ],
      images: [],
      videos: [],
      voices: [],
    })
    expect(compiled.prompt).toContain('@element_2和@element_1同时出现')
  })

  test('does not replace an ASCII name inside a larger word', () => {
    const compiled = compileKlingPrompt({
      prompt: 'Annabelle独自出现,Ann点头。',
      elements: [{ id: 'el_ann', name: 'Ann' }],
      images: [],
      videos: [],
      voices: [],
    })
    expect(compiled.prompt.split('\n\n参考素材:')[0]).toBe('Annabelle独自出现,@element_1点头。')
  })

  test('rewrites legacy @voice_n and keeps valid existing refs', () => {
    const compiled = compileKlingPrompt({
      prompt: '沿用@image_1与@voice_1',
      elements: [],
      images,
      videos: [],
      voices: [{ id: 'vc_1', label: '音色 1' }],
    })
    expect(compiled.prompt).toContain('沿用@image_1与@1')
  })

  test('rejects unknown references', () => {
    expect(() =>
      compileKlingPrompt({
        prompt: '@element_2',
        elements: [{ id: 'el_1', name: '林晚' }],
        images: [],
        videos: [],
        voices: [],
      }),
    ).toThrow(/unknown kling element reference/)
    expect(() =>
      compileKlingPrompt({
        prompt: '@voice_4',
        elements: [],
        images: [],
        videos: [],
        voices: [{ id: 'vc_1', label: '音色 1' }],
      }),
    ).toThrow(/unknown kling voice reference/)
    expect(() =>
      compileKlingPrompt({
        prompt: '@base_1',
        elements: [],
        images: [],
        videos: [{ id: 'v1', label: '参考视频', role: 'feature' }],
        voices: [],
      }),
    ).toThrow(/unknown kling base video reference/)
  })

  test('rejects duplicate videos', () => {
    expect(() =>
      compileKlingPrompt({
        prompt: '参考动作',
        elements: [],
        images: [],
        videos: [
          { id: 'vid_1', label: '参考视频 1', role: 'feature' },
          { id: 'vid_1', label: '参考视频 2', role: 'feature' },
        ],
        voices: [],
      }),
    ).toThrow(/duplicate kling video reference/)
  })

  test('rejects ambiguous subject names instead of guessing', () => {
    expect(() =>
      compileKlingPrompt({
        prompt: '林晚回头',
        elements: [
          { id: 'el_1', name: '林晚' },
          { id: 'el_2', name: '林晚' },
        ],
        images: [],
        videos: [],
        voices: [],
      }),
    ).toThrow(/ambiguous kling subject name/)
  })

  test('enforces provider material limits', () => {
    expect(() =>
      compileKlingPrompt({
        prompt: 'x',
        elements: [],
        images: [],
        videos: [],
        voices: [{ id: 'v1', label: '1' }, { id: 'v2', label: '2' }],
        limits: { maxVoices: 1 },
      }),
    ).toThrow(/at most 1 voices/)
  })
})
