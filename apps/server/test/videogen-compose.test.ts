import { describe, expect, it } from 'vitest'
import {
  createMiniMaxChatComposer,
  createVideoGenComposerFromEnv,
  templateCompose,
  templateComposer,
  type VideoBrief,
} from '../src/videogen/compose.js'

const fullBrief: VideoBrief = {
  shotDescription: '林晚冲进会议室,把文件摔在桌上',
  camera: { framing: '中景', angle: '平视', movement: '推', lens: '35mm' },
  characters: [
    {
      name: '林晚',
      appearance: '短发,黑色西装',
      bio: '科技公司创始人',
      look: { stylingNote: '冷色调妆容', assets: [{ assetId: 'asset_look_1', role: 'reference', sortOrder: 0 }] },
      gender: '女',
      age: 32,
      occupation: 'CEO',
      avatarAssetId: 'asset_avatar_1',
    },
    { name: '周正', appearance: '高瘦,戴眼镜' },
  ],
  set: { name: '会议室', description: '落地玻璃窗,长桌', imageAssetId: 'asset_loc_1' },
}

describe('templateCompose', () => {
  it('assembles 场景 → 角色 → 镜头 → 内容 → 画幅/时长 in order', () => {
    const { prompt, engine } = templateCompose({
      brief: fullBrief,
      prompt: '林晚冲进会议室,把文件摔在桌上',
      durationSec: 5,
      aspectRatio: '16:9',
    })
    expect(engine).toBe('template')
    const lines = prompt.split('\n')
    expect(lines[0]).toBe('布景:会议室,落地玻璃窗,长桌')
    expect(lines[1]).toBe('角色:林晚,短发,黑色西装,造型:冷色调妆容,CEO')
    expect(lines[2]).toBe('角色:周正,高瘦,戴眼镜')
    expect(lines[3]).toBe('镜头:推镜头,中景,平视,35mm')
    expect(lines[4]).toBe('内容:林晚冲进会议室,把文件摔在桌上')
    expect(lines[5]).toBe('画幅 16:9,时长约 5 秒。')
  })

  it('degrades gracefully when materials are missing', () => {
    const { prompt } = templateCompose({
      brief: { shotDescription: 'x', camera: {}, characters: [], set: null },
      prompt: '只有一句话',
      durationSec: 3,
      aspectRatio: '9:16',
    })
    expect(prompt).toBe('内容:只有一句话\n画幅 9:16,时长约 3 秒。')
  })

  it('works without a brief at all', () => {
    const { prompt } = templateCompose({ prompt: 'raw', durationSec: 5, aspectRatio: '16:9' })
    expect(prompt).toBe('内容:raw\n画幅 16:9,时长约 5 秒。')
  })

  it('uses English scaffolding for an English screenplay without translating its creative text', () => {
    const { prompt } = templateCompose({
      contentLanguage: 'en',
      brief: {
        ...fullBrief,
        artStyle: 'Noir',
        shots: [{ text: 'Waves strike the pier', durationSec: 5 }],
        references: ['Set scouting image'],
      },
      prompt: 'She throws the file onto the table',
      durationSec: 5,
      aspectRatio: '16:9',
    })
    expect(prompt).toContain('Art style:Noir')
    expect(prompt).toContain('Set:会议室,落地玻璃窗,长桌')
    expect(prompt).toContain('Characters:林晚,短发,黑色西装,Styling:冷色调妆容,CEO')
    expect(prompt).toContain('Reference image 1:Set scouting image')
    expect(prompt).toContain('Camera:推 camera movement,中景,平视,35mm')
    expect(prompt).toContain('Shot list:1 shot, 5s total.')
    expect(prompt).toContain('Content:She throws the file onto the table')
    expect(prompt).toContain('Aspect ratio 16:9, Duration approx. 5s.')
    expect(prompt).not.toContain('美术风格:')
    expect(prompt).not.toContain('内容:')
  })

  it('clamps over-long prompts to the cap', () => {
    const huge = '长'.repeat(5000)
    const { prompt } = templateCompose({
      brief: { shotDescription: huge, camera: {}, characters: [], set: null },
      prompt: huge,
      durationSec: 5,
      aspectRatio: '16:9',
    })
    expect(prompt.length).toBeLessThanOrEqual(2000)
    expect(prompt.endsWith('…')).toBe(true)
  })

  it('templateComposer is the async wrapper with id template', async () => {
    expect(templateComposer.id).toBe('template')
    const result = await templateComposer.compose({ prompt: 'p', durationSec: 1, aspectRatio: '1:1' })
    expect(result.engine).toBe('template')
  })

  it('leads with 美术风格 and emits the roll timeline as 镜头表 beats', () => {
    const { prompt } = templateCompose({
      brief: {
        ...fullBrief,
        artStyle: '黑色电影',
        shots: [
          { text: '海浪拍打码头', durationSec: 5 },
          { text: '林晚回头,风衣被吹起', durationSec: 10, shotId: 'shot_2' },
        ],
      },
      prompt: '一卷码头戏',
      durationSec: 15,
      aspectRatio: '16:9',
    })
    const lines = prompt.split('\n')
    expect(lines[0]).toBe('美术风格:黑色电影')
    expect(lines[1]).toBe('布景:会议室,落地玻璃窗,长桌')
    expect(lines[4]).toBe('镜头:推镜头,中景,平视,35mm')
    expect(lines[5]).toBe('镜头表:2 个镜头,共 15 秒。')
    expect(lines[6]).toBe('1. 5s 海浪拍打码头')
    expect(lines[7]).toBe('2. 10s 林晚回头,风衣被吹起')
    expect(lines[8]).toBe('内容:一卷码头戏')
  })

  it('omits 美术风格/镜头表 lines for per-shot briefs', () => {
    const { prompt } = templateCompose({
      brief: fullBrief,
      prompt: '单镜头',
      durationSec: 5,
      aspectRatio: '16:9',
    })
    expect(prompt).not.toContain('美术风格')
    expect(prompt).not.toContain('镜头表')
  })

  it('keeps the timed reaction and closing image when reference prose exhausts the template budget', () => {
    const reveal = '林晚翻过工牌，观众看见背面盖着注销章。'
    const ending = '周正说「昨晚才注销的」。待他说完，停一秒看林晚收紧手指。切出时工牌仍在她左手。'
    const { prompt } = templateCompose({
      brief: {
        ...fullBrief,
        set: { name: '车站', description: '候车厅的陈设和光线。'.repeat(250) },
        shots: [{ text: reveal }, { text: ending }],
      },
      prompt: '让观众发现遗失的工牌已经注销',
      durationSec: 8,
      aspectRatio: '16:9',
    })
    expect(prompt).toContain(`1. ${reveal}\n2. ${ending}`)
    expect(prompt).toContain('让观众发现遗失的工牌已经注销')
    expect(prompt.length).toBeLessThanOrEqual(2000)
  })
  it('emits aligned reference labels and planning note without treating them as keyframes', () => {
    const { prompt } = templateCompose({
      brief: {
        shotDescription: 'x', camera: {}, characters: [], set: null,
        references: ['布景「码头」堪景图', '角色「林晚」形象图'],
        note: '缺少参考图:道具未配置',
      },
      prompt: '生成一整卷', durationSec: 5, aspectRatio: '16:9',
    })
    expect(prompt).toContain('参考图 1:布景「码头」堪景图\n参考图 2:角色「林晚」形象图')
    expect(prompt).toContain('规划说明:缺少参考图:道具未配置')
    expect(prompt).not.toContain('关键帧')
  })
})

describe('createMiniMaxChatComposer', () => {
  const input = { brief: fullBrief, prompt: '林晚摔文件', durationSec: 5, aspectRatio: '16:9' }

  function okFetch(content: string): typeof fetch {
    return (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch
  }

  it.each(['seedance', 'kling'])('tells the %s composer to use only explicit visual style', async (provider) => {
    let messages: { role: string; content: string }[] = []
    const composer = createMiniMaxChatComposer({
      apiKey: 'k',
      fetchFn: async (_url, init) => {
        messages = JSON.parse(String(init?.body)).messages
        return new Response(JSON.stringify({ choices: [{ message: { content: '林晚摔文件' } }] }))
      },
    })
    await composer.compose({ ...input, provider })

    expect(messages[0]?.content).toContain('没有选定或明确指定的美术风格时')
    expect(messages[0]?.content).not.toContain('以"主体+场景+事件+风格"开头')
    expect(JSON.parse(messages[1]!.content)['草稿']).not.toContain('美术风格:')
  })

  it.each(['seedance', 'kling'])('passes the ordered production beats to the %s composer', async (provider) => {
    let messages: { role: string; content: string }[] = []
    const shots = [
      { text: '递来的信封有破口，露出林晚的旧名字。' },
      { text: '林晚说「那是我的名字。」说完停一秒，左手攥住信封。结束时信封还在她左手。' },
    ]
    const composer = createMiniMaxChatComposer({
      apiKey: 'k',
      fetchFn: async (_url, init) => {
        messages = JSON.parse(String(init?.body)).messages
        return new Response(JSON.stringify({ choices: [{ message: { content: '统合稿' } }] }))
      },
    })

    await composer.compose({ ...input, provider, brief: { ...fullBrief, shots } })

    expect(messages[0]?.content).toContain('叙事任务与观众新增的信息')
    expect(messages[0]?.content).toContain('保留对白原句、已有的对白和反应时长，以及段末可见状态')
    expect(messages[0]?.content).toContain('独立道具图只补这件道具的外观')
    expect(JSON.parse(messages[1]!.content)['材料'].shots).toEqual(shots)
  })

  it('posts an OpenAI-compatible chat request with materials + draft', async () => {
    let seen: { url: string; init: RequestInit } | null = null
    const fetchFn = (async (url: unknown, init?: RequestInit) => {
      seen = { url: String(url), init: init! }
      return new Response(JSON.stringify({ choices: [{ message: { content: '统合后的提示词' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
    const composer = createMiniMaxChatComposer({ apiKey: 'k', fetchFn })
    const result = await composer.compose(input)
    expect(result).toEqual({ prompt: '统合后的提示词', engine: 'minimax-chat' })
    expect(seen!.url).toBe('https://api.minimaxi.com/v1/chat/completions')
    const headers = seen!.init.headers as Record<string, string>
    expect(headers['authorization']).toBe('Bearer k')
    const body = JSON.parse(String(seen!.init.body)) as {
      model: string
      messages: { role: string; content: string }[]
    }
    expect(body.model).toBe('MiniMax-M2')
    expect(body.messages[0]!.role).toBe('system')
    const userPayload = JSON.parse(body.messages[1]!.content) as Record<string, unknown>
    expect(userPayload['材料']).toMatchObject({ shotDescription: fullBrief.shotDescription })
    expect(userPayload['画幅']).toBe('16:9')
    expect(userPayload['时长秒']).toBe(5)
    expect(typeof userPayload['草稿']).toBe('string')
  })

  it('honors baseUrl/model overrides', async () => {
    let seenUrl = ''
    const fetchFn = (async (url: unknown) => {
      seenUrl = String(url)
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 })
    }) as unknown as typeof fetch
    const composer = createMiniMaxChatComposer({
      apiKey: 'k',
      baseUrl: 'https://api.minimax.io/',
      model: 'abab6.5s-chat',
      fetchFn,
    })
    await composer.compose(input)
    expect(seenUrl).toBe('https://api.minimax.io/v1/chat/completions')
  })

  it('overrides the Chinese LLM-composer contract for English creative content', async () => {
    let seenBody: { messages: { role: string; content: string }[] } | undefined
    const composer = createMiniMaxChatComposer({
      apiKey: 'k',
      fetchFn: (async (_url: unknown, init?: RequestInit) => {
        seenBody = JSON.parse(String(init?.body))
        return new Response(JSON.stringify({ choices: [{ message: { content: 'A continuous English prompt' } }] }), { status: 200 })
      }) as unknown as typeof fetch,
    })
    await composer.compose({ ...input, contentLanguage: 'en' })
    expect(seenBody?.messages[0]?.content).toContain('Language override')
    expect(seenBody?.messages[0]?.content).toContain('entirely in English')
    const userPayload = JSON.parse(seenBody?.messages[1]?.content ?? '{}') as Record<string, unknown>
    expect(userPayload['输出语言']).toBe('English')
    expect(userPayload['草稿']).toContain('Content:林晚摔文件')
  })

  it('falls back to the template draft on non-2xx', async () => {
    const composer = createMiniMaxChatComposer({
      apiKey: 'k',
      fetchFn: (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch,
    })
    const result = await composer.compose(input)
    expect(result.engine).toBe('template')
    expect(result.prompt).toContain('布景:会议室')
  })

  it('falls back on transport failure and on empty content', async () => {
    const throwing = createMiniMaxChatComposer({
      apiKey: 'k',
      fetchFn: (async () => {
        throw new Error('network down')
      }) as unknown as typeof fetch,
    })
    expect((await throwing.compose(input)).engine).toBe('template')

    const empty = createMiniMaxChatComposer({ apiKey: 'k', fetchFn: okFetch('   ') })
    expect((await empty.compose(input)).engine).toBe('template')

    const malformed = createMiniMaxChatComposer({
      apiKey: 'k',
      fetchFn: (async () => new Response(JSON.stringify({ choices: [] }), { status: 200 })) as unknown as typeof fetch,
    })
    expect((await malformed.compose(input)).engine).toBe('template')
  })
})

describe('createVideoGenComposerFromEnv', () => {
  it('defaults to template with no key', () => {
    expect(createVideoGenComposerFromEnv({}).id).toBe('template')
  })
  it('upgrades to minimax-chat when MINIMAX_API_KEY is set', () => {
    expect(createVideoGenComposerFromEnv({ MINIMAX_API_KEY: 'k' }).id).toBe('minimax-chat')
  })
  it('VIDEO_GEN_COMPOSER=template forces the template even with a key', () => {
    expect(
      createVideoGenComposerFromEnv({ MINIMAX_API_KEY: 'k', VIDEO_GEN_COMPOSER: 'template' }).id,
    ).toBe('template')
  })
})
