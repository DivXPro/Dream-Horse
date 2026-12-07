import { join } from 'node:path'
import { readInstalledRuntime } from './agent-plugins.js'

export function loadFormaPackage(profile: string): Promise<Buffer> {
  return readInstalledRuntime(join(profile, 'agent-plugins'), 'forma').then((bytes) => {
    if (!bytes) throw new Error('Install the Forma plugin before generating a model.')
    return bytes
  })
}
