import { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FilmPluginValue } from '@dreamloom/wrangler'
import { validateInteractionConfig, type InteractionComponentDefinition } from '@dreamloom/wrangler-player'
import { describe, expect, it, vi } from 'vitest'
import { InteractionParameterForm, InteractionSchemaForm } from './InteractionParameterForm.js'

it('renders schema-declared list rows, enforcing the item bounds without changing row identity', async () => {
  const user = userEvent.setup()
  const fixture = [{ id: 'first', text: 'Alpha' }]
  function Draft() {
    const [value, onChange] = useState<Record<string, FilmPluginValue>>({ items: fixture })
    return <InteractionSchemaForm schema={{
      type: 'object',
      properties: {
        items: {
          type: 'array', minItems: 1, maxItems: 2,
          items: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
        },
      },
      required: ['items'],
    }} uiSchema={{
      fields: {
        '/items': { list: {
          addLabel: 'Add entry', removeLabel: 'Remove entry', itemLabel: 'Entry {index}', itemKey: 'id',
          itemUiSchema: { fields: { '/text': { label: 'Entry text' } } },
        } },
      },
    }} value={value} onChange={onChange} createItem={() => ({ id: 'second', text: 'Beta' })} />
  }
  render(<Draft />)
  expect(screen.getByRole('button', { name: 'Remove entry' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Add entry' }))
  expect(screen.getByRole('button', { name: 'Add entry' })).toBeDisabled()
  const survivingInput = within(screen.getByRole('group', { name: 'Entry 2' })).getByRole('textbox', { name: 'Entry text' })
  await user.click(within(screen.getByRole('group', { name: 'Entry 1' })).getByRole('button', { name: 'Remove entry' }))
  expect(within(screen.getByRole('group', { name: 'Entry 1' })).getByRole('textbox', { name: 'Entry text' })).toBe(survivingInput)
  expect(survivingInput).toHaveValue('Beta')
  expect(fixture).toEqual([{ id: 'first', text: 'Alpha' }])
})

it('keeps independent custom-control writes made in the same event', async () => {
  const user = userEvent.setup()
  const changes = vi.fn()
  let writeFirst: (value: FilmPluginValue) => void = () => {}
  render(<InteractionSchemaForm schema={{
    type: 'object',
    properties: { first: { type: 'string' }, second: { type: 'string' } },
  }} uiSchema={{ fields: { '/first': { control: 'first' }, '/second': { control: 'second' } } }}
  value={{}} onChange={changes} controls={{
    first: ({ onChange }) => {
      writeFirst = onChange
      return null
    },
    second: ({ onChange }) => <button type="button" onClick={() => {
      writeFirst('first value')
      onChange('second value')
    }}>Write both</button>,
  }} />)
  await user.click(screen.getByRole('button', { name: 'Write both' }))
  expect(changes).toHaveBeenLastCalledWith({ first: 'first value', second: 'second value' })
})

const definition: InteractionComponentDefinition = {
  id: 'sample',
  version: '1.0.0',
  authoring: {
    schemaVersion: 1,
    name: 'Caller',
    templates: ['choice-with-follow-up'],
    paramsSchema: {
      type: 'object',
      properties: {
        network: {
          type: 'object',
          properties: {
            active: { type: 'boolean' },
            'caller/name~': { type: 'string', minLength: 1 },
            note: { type: 'string' },
            volume: { type: 'number', minimum: 0, maximum: 2 },
            ringtone: { type: 'integer', enum: [1, 2] },
          },
          required: ['active', 'caller/name~', 'volume', 'ringtone'],
          additionalProperties: false,
        },
      },
      required: ['network'],
      additionalProperties: false,
    },
    defaultConfig: { network: { active: false, 'caller/name~': 'Lin', volume: 1, ringtone: 1 } },
    uiSchema: {
      order: ['/network/caller~1name~0', '/network/active'],
      groups: [{ id: 'call', label: 'Call settings' }],
      fields: {
        '/network': { group: 'call' },
        '/network/active': { label: 'Active' },
        '/network/caller~1name~0': { label: 'Display name', help: 'Shown on the phone' },
        '/network/note': { label: 'Note', widget: 'textarea', visibleWhen: { field: '/network/active', equals: true } },
        '/network/volume': { label: 'Volume' },
        '/network/ringtone': { label: 'Ringtone' },
      },
    },
    choiceSlots: [],
    preview: {
      manifestUrl: 'https://film.example/sample.json',
      startAt: { flowId: 'sample', nodeId: 'call' },
      media: {},
    },
  },
}

function renderDraft(
  initial: Record<string, FilmPluginValue> = structuredClone(definition.authoring.defaultConfig),
  component = definition,
) {
  const changes = vi.fn<(value: Record<string, FilmPluginValue>) => void>()
  function Draft() {
    const [value, setValue] = useState(initial)
    return <InteractionParameterForm definition={component} value={value} onChange={(next) => {
      changes(next)
      setValue(next)
    }} />
  }
  render(<Draft />)
  return changes
}

describe('InteractionParameterForm', () => {
  it('orders and labels the typed fields and changes only the addressed key', async () => {
    const user = userEvent.setup()
    const changes = renderDraft()
    const group = within(screen.getByRole('group', { name: 'Call settings' }))
    const name = group.getByRole('textbox', { name: 'Display name' })
    const active = group.getByRole('switch', { name: 'Active' })
    const volume = group.getByRole('textbox', { name: 'Volume' })
    expect(name).toHaveAccessibleDescription('Shown on the phone')
    expect(name.compareDocumentPosition(active)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(active.compareDocumentPosition(volume)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

    fireEvent.change(name, { target: { value: 'Mei' } })
    await user.click(group.getByRole('combobox', { name: 'Ringtone' }))
    await user.click(await screen.findByRole('option', { name: '2' }))

    expect(changes).toHaveBeenLastCalledWith({
      network: { active: false, 'caller/name~': 'Mei', volume: 1, ringtone: 2 },
    })
    expect(definition.authoring.defaultConfig.network).toEqual({
      active: false, 'caller/name~': 'Lin', volume: 1, ringtone: 1,
    })
  })

  it('preserves hidden drafts and shows that they still block application', async () => {
    const user = userEvent.setup()
    const changes = renderDraft({
      network: { active: true, 'caller/name~': 'Lin', volume: 1, ringtone: 1, note: false },
    })
    const toggle = screen.getByRole('switch', { name: 'Active' })
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveAttribute('aria-invalid', 'true')

    await user.click(toggle)

    expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull()
    expect(screen.getByText('/network/note', { exact: false })).toBeInTheDocument()
    expect(changes.mock.lastCall?.[0]).toMatchObject({ network: { active: false, note: false } })

    await user.click(toggle)
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'Hold on' } })
    expect(validateInteractionConfig(definition, changes.mock.lastCall?.[0])).toEqual([])
  })

  it('keeps incomplete numeric text editable and publishes only complete numbers as numbers', async () => {
    const user = userEvent.setup()
    const changes = renderDraft()
    const volume = screen.getByRole('textbox', { name: 'Volume' })

    fireEvent.change(volume, { target: { value: '-' } })
    expect(volume).toHaveValue('-')
    expect(volume).toHaveAttribute('aria-invalid', 'true')
    expect(changes.mock.lastCall?.[0]).toMatchObject({ network: { volume: '-' } })
    expect(validateInteractionConfig(definition, changes.mock.lastCall?.[0])).toMatchObject([{ path: '/network/volume' }])

    await user.clear(volume)
    await user.type(volume, '1.05')
    expect(volume).toHaveValue('1.05')
    expect(changes.mock.lastCall?.[0]).toMatchObject({ network: { volume: 1.05 } })
    expect(volume).not.toHaveAttribute('aria-invalid')
  })

  it('places explicitly ordered fields ahead of unlisted siblings even when the parent is ordered', () => {
    renderDraft(undefined, {
      ...definition,
      authoring: {
        ...definition.authoring,
        uiSchema: { ...definition.authoring.uiSchema, order: ['/network', '/network/ringtone'] },
      },
    })

    const ringtone = screen.getByRole('combobox', { name: 'Ringtone' })
    const active = screen.getByRole('switch', { name: 'Active' })
    const volume = screen.getByRole('textbox', { name: 'Volume' })
    expect(ringtone.compareDocumentPosition(active)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(active.compareDocumentPosition(volume)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })
})
