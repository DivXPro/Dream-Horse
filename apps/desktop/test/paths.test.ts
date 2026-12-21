import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureDesktopIdentity, resolveDesktopPaths } from '../src/paths.js'

function fakeApp(overrides: { isPackaged: boolean; userData?: string; home?: string }) {
  return {
    isPackaged: overrides.isPackaged,
    getPath: (name: string) => name === 'home'
      ? overrides.home ?? '/home/user'
      : overrides.userData ?? '/home/user/.config/DreamLoom',
  } as never
}

let savedEnv: string | undefined
let savedResourcesPath: string | undefined
afterEach(() => {
  if (savedEnv === undefined) delete process.env.DREAMLOOM_USER_DATA_DIR
  else process.env.DREAMLOOM_USER_DATA_DIR = savedEnv
  savedEnv = undefined
  if (savedResourcesPath === undefined) delete (process as unknown as Record<string, unknown>).resourcesPath
  else (process as unknown as Record<string, unknown>).resourcesPath = savedResourcesPath
  savedResourcesPath = undefined
})

function stubResourcesPath() {
  // packaged 分支会 join(process.resourcesPath, ...),Node 下该属性不存在,需补齐。
  savedResourcesPath = (process as unknown as Record<string, unknown>).resourcesPath as string | undefined
  ;(process as unknown as Record<string, unknown>).resourcesPath = '/mock/resources'
}

describe('resolveDesktopPaths data-dir isolation', () => {
  it('dev mode uses the (DreamLoom Dev-renamed) userData dir directly, no nesting', () => {
    const paths = resolveDesktopPaths(fakeApp({ isPackaged: false, userData: '/cfg/DreamLoom Dev' }))
    expect(paths.userDataDir).toBe('/cfg/DreamLoom Dev')
    expect(paths.userDataDir).not.toContain('dev/')
  })

  it('packaged mode uses the DreamLoom userData dir directly', () => {
    stubResourcesPath()
    const paths = resolveDesktopPaths(fakeApp({ isPackaged: true, userData: '/cfg/DreamLoom' }))
    expect(paths.userDataDir).toBe('/cfg/DreamLoom')
  })

  it('separates packaged system skills from creative skills in the user home', () => {
    stubResourcesPath()
    const home = join('/home', 'test user')
    const paths = resolveDesktopPaths(fakeApp({ isPackaged: true, home }))
    expect(paths.agentSkillsDir).toBe(join(process.resourcesPath, 'agent', 'skills'))
    expect(paths.agentPluginsDir).toBe(join('/home/user/.config/DreamLoom', 'agent-plugins'))
    expect(paths.creativeSkillTemplatesDir).toBe(join(process.resourcesPath, 'agent', 'creative-skill-templates'))
    expect(paths.editableCreativeSkillsDir).toBe(join(home, '.horse', 'skills'))
    expect(paths.resourcesDir).toBe(join(process.resourcesPath, 'server-resources'))
  })

  it('DREAMLOOM_USER_DATA_DIR overrides both modes (test isolation)', () => {
    stubResourcesPath()
    savedEnv = process.env.DREAMLOOM_USER_DATA_DIR
    process.env.DREAMLOOM_USER_DATA_DIR = '/tmp/隔离 测试目录'
    expect(resolveDesktopPaths(fakeApp({ isPackaged: false })).userDataDir).toBe('/tmp/隔离 测试目录')
    expect(resolveDesktopPaths(fakeApp({ isPackaged: true })).userDataDir).toBe('/tmp/隔离 测试目录')
  })
})

describe('desktop identity', () => {
  it('uses the saved selection even after the old database is removed', () => {
    const parent = mkdtempSync(join(tmpdir(), 'identity-test-'))
    const profile = join(parent, 'DreamHorse')
    try {
      mkdirSync(profile)
      mkdirSync(join(parent, 'DreamLoom'))
      writeFileSync(join(profile, 'data-root.json'), JSON.stringify({ directory: '/mounted/DreamHorse' }))
      writeFileSync(join(parent, 'DreamLoom', 'app.db'), '')
      const paths = new Map<string, string>()
      configureDesktopIdentity({
        isPackaged: true, commandLine: { getSwitchValue: () => '' }, getPath: () => parent,
        setPath: (key: string, value: string) => paths.set(key, value), setName: () => {},
      } as never)
      expect(paths.get('userData')).toBe(profile)
    } finally {
      rmSync(parent, { recursive: true, force: true })
    }
  })

  it.each([
    [true, 'DreamLoom', 'DreamHorse'],
    [true, '@dreamloom/desktop', 'DreamHorse'],
    [false, 'DreamLoom Dev', 'DreamHorse Dev'],
  ] as const)('reuses existing profile %s / %s', (isPackaged, previous, name) => {
    const parent = mkdtempSync(join(tmpdir(), 'identity-test-'))
    const profile = join(parent, previous)
    try {
      mkdirSync(profile, { recursive: true })
      writeFileSync(join(profile, 'app.db'), '')
      const paths = new Map<string, string>()
      let displayName = ''
      configureDesktopIdentity({
        isPackaged, commandLine: { getSwitchValue: () => '' }, getPath: () => parent,
        setPath: (key: string, value: string) => paths.set(key, value),
        setName: (value: string) => { displayName = value },
      } as never)
      expect(displayName).toBe(name)
      expect(paths.get('userData')).toBe(profile)
      expect(paths.get('sessionData')).toBe(profile)
    } finally {
      rmSync(parent, { recursive: true, force: true })
    }
  })
})
