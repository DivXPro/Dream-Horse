import '@testing-library/jest-dom/vitest'
import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { getI18n, initI18n, SUPPORTED_LOCALES, type AppLanguage } from './index.js'
import { en } from './locales/en.js'
import { zhCN } from './locales/zh-CN.js'
import { AppShell } from '../components/AppShell.js'
import { AppRuntimeContext } from '../runtime.js'
import { createTestRuntime } from '../../test/helpers.js'
import { listDramas } from '../dramas/api.js'

vi.mock('../dramas/api.js', () => ({
  listDramas: vi.fn(),
  renameDrama: vi.fn(),
  createDrama: vi.fn(),
  deleteDrama: vi.fn(),
}))
vi.mock('../agent/PiChat.js', () => ({ PiChat: () => null }))

// English-named drama keeps the no-Chinese assertions scoped to chrome copy.
const drama = { id: 'dreamloom', name: 'Riverside', createdAt: 1 }
const CJK = /[一-鿿]/
const storyLabels: Record<AppLanguage, string> = {
  'zh-CN': '故事',
  en: 'Story',
  ja: 'ストーリー',
  ru: 'История',
  fr: 'Histoire',
  es: 'Historia',
  pt: 'História',
  ko: '스토리',
}

function renderShell() {
  const runtime = createTestRuntime()
  return render(
    <AppRuntimeContext.Provider value={runtime}>
      <AppShell />
    </AppRuntimeContext.Provider>,
  )
}

function interpolationVars(template: string): string[] {
  return [...template.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]!).sort()
}

function assertSameInterpolationVars(zh: unknown, enValue: unknown, path: string): void {
  if (typeof zh === 'string' && typeof enValue === 'string') {
    expect(interpolationVars(enValue), `${path} 插值变量集合必须与 zh 一致`).toEqual(
      interpolationVars(zh),
    )
    return
  }
  if (zh && enValue && typeof zh === 'object' && typeof enValue === 'object') {
    for (const key of Object.keys(zh)) {
      assertSameInterpolationVars(
        (zh as Record<string, unknown>)[key],
        (enValue as Record<string, unknown>)[key],
        `${path}.${key}`,
      )
    }
    return
  }
  throw new Error(`语言包结构不一致:${path}`)
}

describe('batch B1 shell i18n', () => {
  beforeEach(async () => {
    location.hash = '#/dramas/dreamloom'
    localStorage.clear()
    // 预设 localStorage 而非 stub navigator:后者会丢失 userAgent 等
    // 原型链属性,tiptap 的 isiOS() 读取时会崩。
    localStorage.setItem('dreamloom-language', 'zh-CN')
    await initI18n()
    vi.mocked(listDramas).mockResolvedValue([drama])
  })

  test('en:侧边栏与顶部导航渲染英文且无中文残留', async () => {
    await getI18n().changeLanguage('en')
    renderShell()

    const sidebar = await screen.findByRole('navigation', { name: 'Projects' })
    expect(within(sidebar).getByRole('button', { name: 'Project Library' })).toBeInTheDocument()
    expect(within(sidebar).getByRole('button', { name: 'Media' })).toBeInTheDocument()
    expect(within(sidebar).getByRole('button', { name: 'Studio Library' })).toBeInTheDocument()
    expect(sidebar.textContent ?? '').not.toMatch(CJK)

    const banner = screen.getByRole('banner')
    const moduleNav = within(banner).getByRole('navigation', { name: 'Project module navigation' })
    for (const label of ['Story', 'Characters', 'Sets', 'Props', 'Worldbuilding', 'Production']) {
      expect(
        within(moduleNav).getByRole('button', { name: new RegExp(`^${label}`) }),
      ).toBeInTheDocument()
    }
    expect(banner.textContent ?? '').not.toMatch(CJK)
  })

  test('zh-CN:侧边栏与顶部导航回验原中文文案', async () => {
    await getI18n().changeLanguage('zh-CN')
    renderShell()

    const sidebar = await screen.findByRole('navigation', { name: '项目' })
    expect(within(sidebar).getByRole('button', { name: '项目库' })).toBeInTheDocument()
    expect(within(sidebar).getByRole('button', { name: '媒体集' })).toBeInTheDocument()
    expect(within(sidebar).getByRole('button', { name: '摄影棚资源库' })).toBeInTheDocument()

    const banner = screen.getByRole('banner')
    const moduleNav = within(banner).getByRole('navigation', { name: '项目模块导航' })
    for (const label of ['故事', '角色', '布景', '道具', '世界观', '制片']) {
      expect(
        within(moduleNav).getByRole('button', { name: new RegExp(`^${label}`) }),
      ).toBeInTheDocument()
    }
  })

  test.each(SUPPORTED_LOCALES)('%s:故事菜单与制片空状态提示使用相同名称', async (locale) => {
    const i18n = getI18n()
    await i18n.changeLanguage(locale)
    renderShell()

    const label = storyLabels[locale]
    const banner = screen.getByRole('banner')
    const moduleNav = await within(banner).findByRole('navigation', { name: i18n.t('shell.nav.modules') })
    expect(await within(moduleNav).findByRole('button', { name: label })).toBeInTheDocument()
    expect(i18n.t('production.view.noEpisode')).toContain(label)
  })

  test('en 语言包模板插值变量集合与 zh 完全一致(common/shell/settings/account)', () => {
    for (const domain of ['common', 'shell', 'settings', 'account'] as const) {
      assertSameInterpolationVars(zhCN[domain], en[domain], domain)
    }
  })

  test('account.localUser / account.localPlan 双语齐备', async () => {
    expect(getI18n().t('account.localUser')).toBe('本地用户')
    expect(getI18n().t('account.localPlan')).toBe('本地版')
    await getI18n().changeLanguage('en')
    expect(getI18n().t('account.localUser')).toBe('Local User')
    expect(getI18n().t('account.localPlan')).toBe('Local')
  })
})
