import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { WorkspaceSession } from '@dreamloom/screenplay-core'
import { App } from './App.js'

describe('web app', () => {
  it('renders a local-first screenplay workspace', () => {
    render(<App />)
    expect(screen.getByRole('heading', { name: 'DreamLoom' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '好莱坞格式' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '亚洲格式' })).toBeInTheDocument()
  })

  it('switches format without mutating the semantic snapshot', async () => {
    const user = userEvent.setup()
    let session: WorkspaceSession | null = null
    render(<App onSessionReady={(value) => (session = value)} />)
    await screen.findByRole('textbox')

    const before = session!.exportSnapshot()
    await user.click(screen.getByRole('button', { name: '亚洲格式' }))

    expect(session!.exportSnapshot()).toEqual(before)
    expect(screen.getByRole('textbox').closest('.dl-script-editor')).toHaveClass('dl-format-asian')
  })

  it('enables entity commands backed by the app entity dictionary', async () => {
    render(<App />)
    await screen.findByRole('textbox')
    expect(screen.getByRole('button', { name: '新建地点' })).toBeEnabled()
  })
})
