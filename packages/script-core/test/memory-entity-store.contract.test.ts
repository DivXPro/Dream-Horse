import { createMemoryEntityStore } from '../src/entity-store.js'
import { describeEntityStoreContract } from './contracts/entity-store.contract.js'

describeEntityStoreContract('memory', async (seed) => ({
  store: createMemoryEntityStore(seed),
  close: async () => {},
}))
