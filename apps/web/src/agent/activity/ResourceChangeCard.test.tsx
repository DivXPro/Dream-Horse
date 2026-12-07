import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { initI18n } from '../../i18n/index.js'
import { ResourceChangeCard } from './ResourceChangeCard.js'
import type { ToolPart } from '../tool-presentation.js'

afterEach(cleanup)

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

const write = (name: string, over: Partial<ToolPart> = {}): ToolPart => ({
  type: `tool-${name}`,
  toolCallId: 'tc1',
  state: 'output-available',
  toolMetadata: { impact: 'write' },
  ...over,
})

describe('ResourceChangeCard', () => {
  test('running writes show an activity line without approval controls', () => {
    render(
      <ResourceChangeCard
        part={write('upsert_character', { state: 'input-available', output: undefined, toolMetadata: { impact: 'write', resource: 'character' } })}
      />,
    )
    expect(screen.getByText('正在处理角色…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /批准|拒绝|approve|reject/i })).not.toBeInTheDocument()
  })

  test('an entity write shows the action and the resource name', () => {
    render(
      <ResourceChangeCard
        part={write('upsert_character', {
          output: { character: { id: 'c1', name: '老周' } },
          toolMetadata: { impact: 'write', resource: 'character' },
        })}
      />,
    )
    expect(screen.getByText('已保存角色')).toBeInTheDocument()
    expect(screen.getByText('老周')).toBeInTheDocument()
    expect(screen.queryByText(/\{/)).not.toBeInTheDocument()
  })

  test('delete distinguishes an actual deletion from a miss', () => {
    const { rerender } = render(
      <ResourceChangeCard
        part={write('delete_character', {
          output: { deleted: true },
          toolMetadata: { impact: 'write', resource: 'character' },
        })}
      />,
    )
    expect(screen.getByText('已删除角色')).toBeInTheDocument()

    rerender(
      <ResourceChangeCard
        part={write('delete_character', {
          toolCallId: 'tc2',
          output: { deleted: false },
          toolMetadata: { impact: 'write', resource: 'character' },
        })}
      />,
    )
    expect(screen.getByText('未找到角色,未删除')).toBeInTheDocument()
  })

  test('episode writes name the episode and use the episode resource', () => {
    const { rerender } = render(
      <ResourceChangeCard
        part={write('update_episode', {
          output: { episodeId: 'episode_1', title: '雨夜来客' },
          toolMetadata: { impact: 'write', resource: 'episode' },
        })}
      />,
    )
    expect(screen.getByText('已更新剧集')).toBeInTheDocument()
    expect(screen.getByText('雨夜来客')).toBeInTheDocument()

    rerender(
      <ResourceChangeCard
        part={write('delete_episode', {
          output: { episodeId: 'episode_1', title: '雨夜来客', deleted: true },
          toolMetadata: { impact: 'write', resource: 'episode' },
        })}
      />,
    )
    expect(screen.getByText('已删除剧集')).toBeInTheDocument()
    expect(screen.getByText('雨夜来客')).toBeInTheDocument()
  })

  test('episode outline writes use the outline resource and name the episode', () => {
    const { rerender } = render(
      <ResourceChangeCard
        part={write('update_episode_outline', {
          output: { episodeId: 'episode_1', title: '雨夜来客', synopsis: '新梗概', updated: true },
          toolMetadata: { impact: 'write', resource: 'episode-outline' },
        })}
      />,
    )
    expect(screen.getByText('已更新分集大纲')).toBeInTheDocument()
    expect(screen.getByText('雨夜来客')).toBeInTheDocument()

    rerender(
      <ResourceChangeCard
        part={write('delete_episode_outline', {
          toolCallId: 'tc2',
          output: { episodeId: 'episode_1', title: '雨夜来客', deleted: true },
          toolMetadata: { impact: 'write', resource: 'episode-outline' },
        })}
      />,
    )
    expect(screen.getByText('已删除分集大纲')).toBeInTheDocument()
    expect(screen.getByText('雨夜来客')).toBeInTheDocument()
  })

  test.each([
    { tool: 'create_storyboard_shots', resource: 'storyboard-shot', receipt: '已写入 2 个分镜' },
    { tool: 'create_production_shots', resource: 'production-roll', receipt: '已写入 2 个镜头' },
  ] as const)('$tool reports the count using the matching term', ({ tool, resource, receipt }) => {
    render(
      <ResourceChangeCard
        part={write(tool, {
          output: { shotIds: ['a', 'b'] },
          toolMetadata: { impact: 'write', resource },
        })}
      />,
    )
    expect(screen.getByText(receipt)).toBeInTheDocument()
  })

  test('video jobs show their status and id', () => {
    render(
      <ResourceChangeCard
        part={write('create_video_job', {
          output: { jobId: 'job_1', status: 'queued' },
          toolMetadata: { impact: 'write', resource: 'video-job' },
        })}
      />,
    )
    expect(screen.getByText('已提交视频任务')).toBeInTheDocument()
    expect(screen.getByText('任务状态:queued')).toBeInTheDocument()
    expect(screen.getByText('任务 ID:job_1')).toBeInTheDocument()
  })

  test('errors are expanded, destructive and visible', () => {
    render(
      <ResourceChangeCard
        part={write('upsert_character', {
          state: 'output-error',
          errorText: 'provider down',
          toolMetadata: { impact: 'write', resource: 'character' },
        })}
      />,
    )
    expect(screen.getByText('角色操作失败')).toBeInTheDocument()
    expect(screen.getByText('provider down')).toBeInTheDocument()
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button').className).toContain('text-destructive')
  })

  test('the user can expand and collapse a completed chip', () => {
    render(
      <ResourceChangeCard
        part={write('upsert_character', {
          output: { character: { id: 'c1', name: '老周' } },
          toolMetadata: { impact: 'write', resource: 'character' },
        })}
      />,
    )
    const toggle = screen.getByRole('button')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('老周')).toBeInTheDocument()
  })

  test('an error-shaped write output is a failure, not a success', () => {
    render(
      <ResourceChangeCard
        part={write('upsert_character_relation', {
          output: { error: '端点不存在:c9' },
          toolMetadata: { impact: 'write', resource: 'relationship' },
        })}
      />,
    )
    expect(screen.getByText('关系操作失败')).toBeInTheDocument()
    expect(screen.getByText('错误:端点不存在:c9')).toBeInTheDocument()
    expect(screen.queryByText('已保存关系')).not.toBeInTheDocument()
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button').className).toContain('text-destructive')
  })

  test('a delete without an explicit deleted flag is not reported as successful', () => {
    const { rerender } = render(
      <ResourceChangeCard
        part={write('delete_character', {
          output: { error: '数据库不可用' },
          toolMetadata: { impact: 'write', resource: 'character' },
        })}
      />,
    )
    expect(screen.getByText('角色操作失败')).toBeInTheDocument()
    expect(screen.queryByText('已删除角色')).not.toBeInTheDocument()

    rerender(
      <ResourceChangeCard
        part={write('delete_character', {
          toolCallId: 'tc2',
          output: {},
          toolMetadata: { impact: 'write', resource: 'character' },
        })}
      />,
    )
    expect(screen.getByText('未能确认角色已删除')).toBeInTheDocument()
    expect(screen.queryByText('已删除角色')).not.toBeInTheDocument()
  })

  test('clearing storyboard shots reports the confirmed count and the empty case', () => {
    const { rerender } = render(
      <ResourceChangeCard
        part={write('delete_storyboard_shots', {
          output: { deleted: 2 },
          toolMetadata: { impact: 'write', resource: 'storyboard-shot' },
        })}
      />,
    )
    expect(screen.getByText('已清空 2 个分镜')).toBeInTheDocument()

    rerender(
      <ResourceChangeCard
        part={write('delete_storyboard_shots', {
          toolCallId: 'tc2',
          output: { deleted: 0 },
          toolMetadata: { impact: 'write', resource: 'storyboard-shot' },
        })}
      />,
    )
    expect(screen.getByText('没有可清空的分镜')).toBeInTheDocument()
  })

  test('a failed image job overrides a legacy video resource label', () => {
    render(
      <ResourceChangeCard
        part={write('get_job_status', {
          input: { kind: 'image', jobId: 'imgjob_1' },
          output: { found: true, status: 'failed', error: { code: 'E_GPU', message: 'GPU quota exhausted' } },
          toolMetadata: { impact: 'write', resource: 'video-job' },
        })}
      />,
    )
    expect(screen.getByText('图片操作失败')).toBeInTheDocument()
    expect(screen.getByText('错误:GPU quota exhausted')).toBeInTheDocument()
    expect(screen.getByRole('button').className).toContain('text-destructive')
  })

  test('a failed video job uses the video resource', () => {
    render(
      <ResourceChangeCard
        part={write('get_job_status', {
          input: { kind: 'video', jobId: 'vidjob_1' },
          output: { found: true, status: 'failed', error: { code: 'E_VIDEO', message: 'render failed' } },
          toolMetadata: { impact: 'write' },
        })}
      />,
    )
    expect(screen.getByText('视频操作失败')).toBeInTheDocument()
  })
})
