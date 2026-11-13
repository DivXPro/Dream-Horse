import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, test } from 'vitest'
import { getI18n, initI18n, useTranslation } from './index.js'
import { en } from './locales/en.js'
import { zhCN } from './locales/zh-CN.js'
import { ToolCard } from '../agent/ToolCard.js'
import { groupSessionsByRecency } from '../agent/sessions.js'
import type { AgentSessionDto } from '../agent/api.js'

const CJK = /[一-鿿]/
const DAY_MS = 24 * 60 * 60 * 1000

// 固定锚点 2026-09-20 12:00 本地时间(与 sessions.test.ts 一致)。
const NOW = new Date(2026, 8, 20, 12, 0, 0).getTime()
const startOfToday = new Date(NOW)
startOfToday.setHours(0, 0, 0, 0)
const TODAY = startOfToday.getTime()

function makeSession(id: string, updatedAt: number): AgentSessionDto {
  return {
    id,
    dramaId: 'dreamloom',
    title: `Session ${id}`,
    provider: null,
    model: null,
    pinnedAt: null,
    archivedAt: null,
    createdAt: updatedAt,
    updatedAt,
  }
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

/** 渲染侧把分组 label 的 { key, params } 经 t() 展开(生产侧即 PiChat 的做法)。 */
function SessionGroupLabels({ sessions, now }: { sessions: AgentSessionDto[]; now: number }) {
  const { t } = useTranslation()
  const groups = groupSessionsByRecency(sessions, now)
  return (
    <>
      {groups.map((group) => (
        <p key={`${group.label.key}:${JSON.stringify(group.label.params ?? {})}`}>
          {group.label.params ? t(group.label.key, group.label.params) : t(group.label.key)}
        </p>
      ))}
    </>
  )
}

describe('batch B2 agent chat i18n', () => {
  beforeEach(async () => {
    localStorage.clear()
    localStorage.setItem('dreamloom-language', 'zh-CN')
    await initI18n()
  })

  test('en:ToolCard 工具名与状态标签渲染英文且无中文残留', async () => {
    await getI18n().changeLanguage('en')
    const { container } = render(<ToolCard part={{ toolCallId: 'tc1', type: 'tool-list_characters', state: 'input-available', input: {} }} />)
    expect(screen.getByText('List characters')).toBeInTheDocument()
    expect(screen.getByText('Running…')).toBeInTheDocument()
    expect(container.textContent ?? '').not.toMatch(CJK)
  })

  test('zh-CN:ToolCard 回验原中文工具名与状态标签', async () => {
    await getI18n().changeLanguage('zh-CN')
    render(<ToolCard part={{ toolCallId: 'tc1', type: 'tool-list_characters', state: 'input-available', input: {} }} />)
    expect(screen.getByText('查询人物')).toBeInTheDocument()
    expect(screen.getByText('执行中…')).toBeInTheDocument()
  })

  test('en:会话分组渲染英文标签,月份按 en 语法', async () => {
    await getI18n().changeLanguage('en')
    const sessions = [
      makeSession('today', TODAY + 60_000),
      makeSession('yesterday', TODAY - DAY_MS + 60_000),
      makeSession('week', TODAY - 3 * DAY_MS),
      makeSession('month', TODAY - 20 * DAY_MS),
      makeSession('aug', new Date(2026, 7, 15, 9, 0).getTime()),
    ]
    render(<SessionGroupLabels sessions={sessions} now={NOW} />)
    expect(screen.getByText('Today')).toBeInTheDocument()
    expect(screen.getByText('Yesterday')).toBeInTheDocument()
    expect(screen.getByText('Last 7 days')).toBeInTheDocument()
    expect(screen.getByText('Last 30 days')).toBeInTheDocument()
    // en 月份语法:{{m}}/{{y}}
    expect(screen.getByText('8/2026')).toBeInTheDocument()
  })

  test('zh-CN:会话分组回验原中文标签与月份模板', async () => {
    await getI18n().changeLanguage('zh-CN')
    const sessions = [
      makeSession('today', TODAY + 60_000),
      makeSession('aug', new Date(2026, 7, 15, 9, 0).getTime()),
    ]
    render(<SessionGroupLabels sessions={sessions} now={NOW} />)
    expect(screen.getByText('今天')).toBeInTheDocument()
    expect(screen.getByText('2026 年 8 月')).toBeInTheDocument()
  })

  test('en 语言包模板插值变量集合与 zh 完全一致(agent)', () => {
    assertSameInterpolationVars(zhCN.agent, en.agent, 'agent')
  })
})
