import type { IProject } from '@dreamerbird/core'
import { expect, it } from 'vitest'
import { stageModeling, withModelingAccess } from './modelingAccess'

it('revokes modeling access on abort, completion and failure, scoped to one project', async () => {
  const project = {} as IProject
  const { agentEditLease } = stageModeling
  const controller = new AbortController()
  await withModelingAccess(project, controller.signal, async () => {
    expect(agentEditLease(project)).toBeDefined()
    expect(agentEditLease({} as IProject)).toBeUndefined()
    controller.abort()
    expect(agentEditLease(project)).toBeUndefined()
  })
  const signal = new AbortController().signal
  const previous = await withModelingAccess(project, signal, async () => agentEditLease(project))
  expect(previous).toBeDefined()
  expect(agentEditLease(project)).toBeUndefined()
  await expect(withModelingAccess(project, signal, async () => {
    expect(agentEditLease(project)).not.toBe(previous)
    throw new Error('failed')
  })).rejects.toThrow('failed')
  expect(agentEditLease(project)).toBeUndefined()
})
