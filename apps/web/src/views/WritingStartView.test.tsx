import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { createTestRuntime } from '../../test/helpers.js'
import { AppRuntimeContext } from '../runtime.js'
import { WritingStartView } from './WritingStartView.js'
import { initI18n } from '../i18n/index.js'
import { setWritingEntry } from '../dramas/api.js'
import { AGENT_PROMPT_EVENT } from '../agent/prompt-request.js'
import type { AgentPromptRequest } from '../agent/prompt-request.js'

vi.mock('../dramas/api.js', () => ({
  setWritingEntry: vi.fn().mockResolvedValue(undefined),
}))

function captureAgentPrompts() {
  const prompts: AgentPromptRequest[] = []
  const listener = (event: Event) => {
    prompts.push((event as CustomEvent<AgentPromptRequest>).detail)
  }
  window.addEventListener(AGENT_PROMPT_EVENT, listener)
  return () => {
    window.removeEventListener(AGENT_PROMPT_EVENT, listener)
    cleanup()
    return prompts
  }
}

beforeEach(async () => {
  location.hash = '#/dramas/dreamloom/start'
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
  vi.mocked(setWritingEntry).mockClear()
})

function renderStart(medium: 'film' | 'series') {
  const runtime = { ...createTestRuntime(), medium }
  return render(
    <AppRuntimeContext.Provider value={runtime}>
      <WritingStartView dramaName="暗河" medium={medium} />
    </AppRuntimeContext.Provider>,
  )
}

test('剧集起点提供剧本与分集大纲，直接写剧本进入显式剧本路由', () => {
  renderStart('series')

  expect(screen.getByTestId('start-outline')).toBeInTheDocument()
  expect(screen.queryByTestId('start-blueprint')).not.toBeInTheDocument()

  fireEvent.click(screen.getByTestId('start-script'))
  expect(location.hash).toBe('#/dramas/dreamloom/script')
  expect(setWritingEntry).toHaveBeenCalledWith('dreamloom', 'script')
})

test('剧集起点可以先进分集大纲', () => {
  renderStart('series')

  fireEvent.click(screen.getByTestId('start-outline'))
  expect(location.hash).toBe('#/dramas/dreamloom/outline')
  expect(setWritingEntry).toHaveBeenCalledWith('dreamloom', 'outline')
})

test('电影起点只提供全片蓝图，不出现分集大纲', () => {
  renderStart('film')

  expect(screen.getByTestId('start-blueprint')).toBeInTheDocument()
  expect(screen.queryByTestId('start-outline')).not.toBeInTheDocument()

  fireEvent.click(screen.getByTestId('start-blueprint'))
  expect(location.hash).toBe('#/dramas/dreamloom/blueprint')
  expect(setWritingEntry).toHaveBeenCalledWith('dreamloom', 'blueprint')
})

test('手动入口使用同尺寸配图卡片', () => {
  renderStart('film')

  for (const id of ['start-script', 'start-blueprint']) {
    const card = screen.getByTestId(id)
    expect(card).toHaveClass('grid', 'grid-rows-[112px_1fr]', 'overflow-hidden')
    expect(card.querySelector('img')?.getAttribute('src')).toMatch(/\.webp$/)
  }
})

test('欢迎页采用 Beautiful UI Prompt Bar 展示壳，移除重复说明与跳过入口', () => {
  renderStart('series')

  const input = screen.getByRole('textbox', { name: '向 Agent 描述你的创作想法' })
  expect(input.parentElement?.children).toHaveLength(1)
  expect(input.tagName).toBe('TEXTAREA')
  expect(input).toHaveAttribute('rows', '3')
  expect(input).toHaveAttribute('autocomplete', 'off')
  expect(input).toHaveAttribute('autocorrect', 'off')
  expect(input).toHaveAttribute('spellcheck', 'false')
  expect(screen.getByTestId('start-prompt-bar')).toHaveClass('rounded-xl', 'border-border')
  expect(screen.getByRole('button', { name: '发送到 Agent' })).toBeDisabled()
  expect(screen.queryByText('先直接写剧本')).not.toBeInTheDocument()
  expect(screen.queryByText(/大纲不是关卡/)).not.toBeInTheDocument()
  expect(screen.queryByText(/本集发生什么/)).not.toBeInTheDocument()
  expect(screen.queryByText('打开空白剧本')).not.toBeInTheDocument()
  expect(screen.queryByText('打开分集大纲')).not.toBeInTheDocument()
})

test('欢迎页输入提交后进入剧本页，并通过现有 Agent 对话发送', () => {
  const finish = captureAgentPrompts()
  renderStart('series')

  const input = screen.getByRole('textbox', { name: '向 Agent 描述你的创作想法' })
  const send = screen.getByRole('button', { name: '发送到 Agent' })
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.change(input, { target: { value: '帮我构思一个雨夜重逢的开场' } })
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(input).toHaveValue('帮我构思一个雨夜重逢的开场')

  fireEvent.keyDown(input, { key: 'Enter' })
  expect(input).toHaveValue('')
  expect(send).toBeDisabled()
  expect(location.hash).toBe('#/dramas/dreamloom/script')
  expect(setWritingEntry).toHaveBeenCalledWith('dreamloom', 'script')
  fireEvent.change(input, { target: { value: '再设计一个关键转折' } })
  fireEvent.click(send)

  expect(finish()).toEqual([
    { text: '帮我构思一个雨夜重逢的开场', files: [] },
    { text: '再设计一个关键转折', files: [] },
  ])
})

test('欢迎页可仅提交附件给 Agent', () => {
  const finish = captureAgentPrompts()
  renderStart('series')

  const input = screen.getByRole('textbox', { name: '向 Agent 描述你的创作想法' })
  const fileInput = screen.getByLabelText('选择附件')
  const file = new File(['雨夜，旧车站。'], 'opening.txt', { type: 'text/plain' })
  fireEvent.change(fileInput, { target: { files: [file] } })
  expect(screen.getByText('opening.txt')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '发送到 Agent' }))
  expect(location.hash).toBe('#/dramas/dreamloom/script')

  const prompts = finish()
  expect(prompts).toHaveLength(1)
  expect(prompts[0]?.text).toBe('')
  expect(prompts[0]?.files).toEqual([file])

  cleanup()
  renderStart('series')
  fireEvent.change(screen.getByLabelText('选择附件'), { target: { files: [file] } })
  fireEvent.click(screen.getByRole('button', { name: '移除 opening.txt' }))
  expect(screen.queryByText('opening.txt')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '发送到 Agent' })).toBeDisabled()
})
