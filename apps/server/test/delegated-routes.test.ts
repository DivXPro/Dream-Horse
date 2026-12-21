import { expect, test } from 'vitest'
import { isDelegatedAgentRoute } from '../src/agent/delegated-routes.js'

test('delegated agents may read asset bytes but not the browser asset route', () => {
  expect(isDelegatedAgentRoute('GET', '/api/dramas/:dramaId/agent/assets/:id')).toBe(true)
  expect(isDelegatedAgentRoute('GET', '/api/dramas/:dramaId/assets/:id')).toBe(false)
})
