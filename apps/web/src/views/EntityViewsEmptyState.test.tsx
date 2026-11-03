import '@testing-library/jest-dom/vitest'
import type { ComponentType, ReactElement } from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AppRuntimeContext } from '../runtime.js'
import { createTestRuntime } from '../../test/helpers.js'
import { CharactersView } from './CharactersView.js'
import { LocationsView } from './LocationsView.js'
import { PropsView } from './PropsView.js'

function renderEmptyView(View: ComponentType): ReturnType<typeof render> {
  const runtime = createTestRuntime()
  for (const character of runtime.entityStore.getCharacters()) {
    runtime.entityStore.deleteCharacter(character.id)
  }
  for (const location of runtime.entityStore.getLocations()) {
    runtime.entityStore.deleteLocation(location.id)
  }
  for (const prop of runtime.entityStore.getProps()) {
    runtime.entityStore.deleteProp(prop.id)
  }
  const ui: ReactElement = <View />
  return render(<AppRuntimeContext.Provider value={runtime}>{ui}</AppRuntimeContext.Provider>)
}

describe('实体页面空状态', () => {
  it.each([
    [CharactersView, '角色，从这里登场'],
    [LocationsView, '为故事找到发生的地方'],
    [PropsView, '让小物件也有故事'],
  ])('%s 在无数据时展示完整空状态', (View, title) => {
    renderEmptyView(View)

    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
  })
})
