import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { createInteractiveFlowRuntime } from '../../test/interactive-flow-fixture.js'
import { AppRuntimeContext } from '../runtime.js'
import { CharactersView } from './CharactersView.js'

test('characters are filtered by story flow', async () => {
  const user = userEvent.setup()
  const runtime = createInteractiveFlowRuntime()
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <CharactersView />
    </AppRuntimeContext.Provider>,
  )

  expect(screen.getByText('Alice')).toBeInTheDocument()
  expect(screen.getByText('Bob')).toBeInTheDocument()
  const filter = screen.getByRole('combobox', { name: '按流程筛选' })
  expect(filter).toHaveTextContent('全部流程')

  await user.click(filter)
  await user.click(await screen.findByRole('option', { name: 'Pavilion route' }))

  expect(screen.queryByText('Alice')).not.toBeInTheDocument()
  expect(screen.getByText('Bob')).toBeInTheDocument()
})
