import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { PosePickerFrame } from '../../node_modules/@dreamerbird/workbench/dist/scene/poseMode/PosePickerFrame.js'

test('keeps identically named categories from different plugins separate', () => {
  const onPick = vi.fn()
  render(<PosePickerFrame
    current="bind"
    onClose={() => {}}
    onPick={onPick}
    options={[
      { key: 'bind', label: 'T pose' },
      { key: 'lib:first', label: 'First', pack: { id: 'one', version: '1.0.0', name: 'Pack One', category: { id: 'basic', name: 'Basic' } } },
      { key: 'lib:second', label: 'Second', pack: { id: 'two', version: '1.0.0', name: 'Pack Two', category: { id: 'basic', name: 'Basic' } } },
    ]}
  />)
  const picker = screen.getByTestId('PosePickerFrame')
  expect(within(picker).getByText('Pack One')).toBeTruthy()
  expect(within(picker).getByText('Pack Two')).toBeTruthy()
  expect(within(picker).getAllByText('Basic')).toHaveLength(2)
  fireEvent.click(within(picker).getByRole('button', { name: 'Second' }))
  expect(onPick).toHaveBeenCalledWith('lib:second')
})
