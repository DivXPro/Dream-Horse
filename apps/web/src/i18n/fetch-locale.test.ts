import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

type I18nModule = typeof import('./index.js')
type FetchLocaleModule = typeof import('./fetch-locale.js')

// Each case re-imports both modules fresh: fetch-locale keeps a module-level
// `installed` flag (the idempotency guarantee), and its import of ./index.js
// must resolve to the same fresh copy so getI18n() sees the instance we init.
async function setup(language: 'en' | 'zh-CN' = 'en') {
  vi.resetModules()
  localStorage.clear()
  localStorage.setItem('dreamloom-language', language)

  const [{ initI18n, getI18n }, { installLocaleFetchHook }] = (await Promise.all([
    import('./index.js'),
    import('./fetch-locale.js'),
  ])) as [I18nModule, FetchLocaleModule]
  await initI18n()

  // Stub BEFORE installing so the wrapper captures this spy as `original`.
  const stub = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) =>
    Promise.resolve(new Response('ok')),
  )
  vi.stubGlobal('fetch', stub)

  return { getI18n, installLocaleFetchHook, stub }
}

function headersOf(call: unknown[]): Headers {
  const init = call[1] as RequestInit | undefined
  const input = call[0] as Request
  return new Headers(init?.headers ?? input.headers)
}

describe('installLocaleFetchHook', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  test('字符串 URL:注入 Accept-Language 后委托 original', async () => {
    const { installLocaleFetchHook, stub } = await setup('en')
    installLocaleFetchHook()

    await fetch('/api/x')

    expect(stub).toHaveBeenCalledTimes(1)
    expect(stub.mock.calls[0]![0]).toBe('/api/x')
    expect(headersOf(stub.mock.calls[0]!).get('accept-language')).toBe('en')
  })

  test('入参是 Request:新 Request 带合并头,且不 mutate 原 Request', async () => {
    const { installLocaleFetchHook, stub } = await setup('en')
    installLocaleFetchHook()

    const request = new Request('http://localhost/api/x', {
      headers: { 'X-Custom': 'keep-me' },
    })
    await fetch(request)

    expect(stub).toHaveBeenCalledTimes(1)
    const forwarded = stub.mock.calls[0]![0] as Request
    expect(forwarded).not.toBe(request)
    expect(forwarded.headers.get('x-custom')).toBe('keep-me')
    expect(forwarded.headers.get('accept-language')).toBe('en')
    // 原 Request 头不可变,包装层只能克隆不能改
    expect(request.headers.get('accept-language')).toBeNull()
  })

  test('init 已有其他 header 全部保留,Accept-Language 覆盖为当前语言', async () => {
    const { installLocaleFetchHook, stub } = await setup('en')
    installLocaleFetchHook()

    await fetch('/api/x', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Other': '1',
        'Accept-Language': 'fr',
      },
      body: '{}',
    })

    const [, init] = stub.mock.calls[0]!
    const headers = new Headers((init as RequestInit).headers)
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('x-other')).toBe('1')
    expect(headers.get('accept-language')).toBe('en')
  })

  test('语言切换后同一包装读到新值,无需重新 install', async () => {
    const { getI18n, installLocaleFetchHook, stub } = await setup('en')
    installLocaleFetchHook()

    await fetch('/api/x')
    expect(headersOf(stub.mock.calls[0]!).get('accept-language')).toBe('en')

    await getI18n().changeLanguage('zh-CN')
    await fetch('/api/y')
    expect(headersOf(stub.mock.calls[1]!).get('accept-language')).toBe('zh-CN')
  })

  test('幂等:重复 install 不二次包装,method/body/duplex 透传', async () => {
    const { installLocaleFetchHook, stub } = await setup('en')
    installLocaleFetchHook()
    const wrapped = globalThis.fetch

    installLocaleFetchHook()
    installLocaleFetchHook()
    expect(globalThis.fetch).toBe(wrapped)

    await fetch('/api/x', {
      method: 'POST',
      headers: { 'X-Other': '1' },
      body: 'payload',
      duplex: 'half',
    } as RequestInit)

    // 一次 fetch 只命中 original 一次——若被二次包装会变成两次调用
    expect(stub).toHaveBeenCalledTimes(1)
    const [, init] = stub.mock.calls[0]!
    const forwarded = init as RequestInit
    expect(forwarded.method).toBe('POST')
    expect(forwarded.body).toBe('payload')
    // dom lib 的 RequestInit 尚未收录 duplex(undici 已支持),读取时单独放宽类型
    expect((forwarded as RequestInit & { duplex?: string }).duplex).toBe('half')
    expect(new Headers(forwarded.headers).get('x-other')).toBe('1')
    expect(new Headers(forwarded.headers).get('accept-language')).toBe('en')
  })
})
