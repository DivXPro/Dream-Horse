import { importModelFiles } from '@dreamerbird/camera-studio'

export async function importModels(files: File[], beforeWrite: () => void): Promise<void> {
  beforeWrite()
  await importModelFiles(files, undefined, undefined, beforeWrite)
}
