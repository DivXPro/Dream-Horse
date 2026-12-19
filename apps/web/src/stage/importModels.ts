import { importModelFiles } from '@dreamerbird/workbench'

export const MODEL_IMPORT_ACCEPT = '.glb,.gltf,.fbx,.bin,image/*'

export async function importModels(files: File[], beforeWrite: () => void, connection?: { importModels(files: File[]): Promise<unknown> } | undefined): Promise<void> {
  beforeWrite()
  if (connection) {
    await connection.importModels(files)
    return
  }
  await importModelFiles(files, undefined, undefined, beforeWrite)
}
