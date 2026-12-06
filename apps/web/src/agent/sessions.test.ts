import { describe, expect, test } from 'vitest'
import type { AgentSessionDto } from './api.js'
import { groupSessionsByRecency, isSessionUnread } from './sessions.js'

const DAY_MS = 24 * 60 * 60 * 1000

function makeSession(id: string, updatedAt: number): AgentSessionDto {
  return {
    id,
    dramaId: 'dreamloom',
    title: `会话 ${id}`,
    provider: null,
    model: null,
    pinnedAt: null,
    archivedAt: null,
    createdAt: updatedAt,
    updatedAt,
  }
}

// 固定锚点 2026-09-20 12:00 本地时间。
const NOW = new Date(2026, 8, 20, 12, 0, 0).getTime()
const startOfToday = new Date(NOW)
startOfToday.setHours(0, 0, 0, 0)
const TODAY = startOfToday.getTime()

describe('groupSessionsByRecency', () => {
  test('今天/昨天/7 天内/30 天内边界与月份分组,空组不产出', () => {
    const sessions = [
      makeSession('today-1', TODAY + 3 * 60 * 60 * 1000),
      makeSession('today-2', TODAY), // 当天 0 点整仍属今天
      makeSession('yesterday', TODAY - 1),
      makeSession('week', TODAY - 3 * DAY_MS),
      makeSession('month', TODAY - 20 * DAY_MS),
      makeSession('aug-1', new Date(2026, 7, 15, 9, 0).getTime()),
      makeSession('aug-2', new Date(2026, 7, 2, 9, 0).getTime()),
      makeSession('jun', new Date(2026, 5, 30, 9, 0).getTime()),
    ]
    const groups = groupSessionsByRecency(sessions, NOW)
    expect(groups.map((g) => g.label)).toEqual([
      { key: 'agent.sessions.today' },
      { key: 'agent.sessions.yesterday' },
      { key: 'agent.sessions.week' },
      { key: 'agent.sessions.month' },
      { key: 'agent.sessions.monthGroup', params: { y: 2026, m: 8 } },
      { key: 'agent.sessions.monthGroup', params: { y: 2026, m: 6 } },
    ])
    expect(groups[0]?.sessions.map((s) => s.id)).toEqual(['today-1', 'today-2'])
    // 月份组内保持输入顺序(新→旧)。
    expect(groups[4]?.sessions.map((s) => s.id)).toEqual(['aug-1', 'aug-2'])
  })

  test('空输入与单一分组', () => {
    expect(groupSessionsByRecency([], NOW)).toEqual([])
    const only = groupSessionsByRecency([makeSession('a', TODAY - 2 * DAY_MS)], NOW)
    expect(only).toEqual([{ label: { key: 'agent.sessions.week' }, sessions: [expect.objectContaining({ id: 'a' })] }])
  })

  test('未来时间归入今天,月份边界 30 天整仍属 30 天内', () => {
    const groups = groupSessionsByRecency(
      [makeSession('future', NOW + DAY_MS), makeSession('d30', TODAY - 30 * DAY_MS)],
      NOW,
    )
    expect(groups.map((g) => g.label)).toEqual([{ key: 'agent.sessions.today' }, { key: 'agent.sessions.month' }])
  })

  test('置顶会话单独成组并排在所有时间分组之前', () => {
    const pinned = {
      ...makeSession('pinned', TODAY - 60 * DAY_MS),
      pinnedAt: TODAY - DAY_MS,
    }
    const groups = groupSessionsByRecency(
      [makeSession('today', TODAY + 60_000), pinned],
      NOW,
    )
    expect(groups.map((group) => group.label)).toEqual([
      { key: 'agent.sessions.pinned' },
      { key: 'agent.sessions.today' },
    ])
    expect(groups[0]?.sessions.map((session) => session.id)).toEqual(['pinned'])
  })
})

describe('isSessionUnread', () => {
  test('只在已有已读版本且会话版本前进时标记未读', () => {
    const session = makeSession('s1', 10)
    expect(isSessionUnread(session, {})).toBe(false)
    expect(isSessionUnread(session, { s1: 10 })).toBe(false)
    expect(isSessionUnread(session, { s1: 9 })).toBe(true)
  })
})
