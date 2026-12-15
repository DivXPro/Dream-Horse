import { importModelFiles } from '@dreamerbird/workbench'

export const MODEL_IMPORT_ACCEPT = '.glb,.gltf,.fbx,.bin,image/*'

export async function importModels(files: File[], beforeWrite: () => void): Promise<void> {
  beforeWrite()
  await importModelFiles(files, undefined, undefined, beforeWrite)
}
