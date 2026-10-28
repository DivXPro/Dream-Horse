import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { buildAgentSystemPrompt } from '../src/agent/prompt.js'

describe('buildAgentSystemPrompt', () => {
  test('real skills dir: persona + all three skill sections', () => {
    const prompt = buildAgentSystemPrompt()
    expect(prompt).toContain('DreamLoom')
    expect(prompt).toContain('道具')
    expect(prompt).toContain('系统操作指南')
    expect(prompt).toContain('剧本创作原则')
    expect(prompt).toContain('人物形象描述')
    expect(prompt).toContain('面部容貌')
    expect(prompt).toContain('眉眼鼻唇')
    expect(prompt).toContain('自动分镜原则')
  })

  const tmp = mkdtempSync(join(tmpdir(), 'pi-prompt-'))
  afterAll(() => rmSync(tmp, { recursive: true, force: true }))

  test('missing skill files are skipped without failing', () => {
    writeFileSync(join(tmp, 'system-operation.md'), '# 仅操作指南')
    const prompt = buildAgentSystemPrompt(new URL(`file://${tmp}/`))
    expect(prompt).toContain('仅操作指南')
    expect(prompt).not.toContain('自动分镜原则')
  })
})
