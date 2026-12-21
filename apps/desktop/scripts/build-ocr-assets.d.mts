export type OcrAssetFormat = 'tar.gz' | 'zip'

export interface OcrManifestEntry {
  key: string
  /** 归档文件名;清单里的 url 由 buildManifest 拼成 `<baseUrl>/<file>`。 */
  file: string
  sha256: string
  format: OcrAssetFormat
  /** 可执行文件相对解压目录的路径。 */
  bin: string
  /** 动态库目录相对路径;win32 为 '.'(DLL 与 exe 同级)。 */
  libDir?: string
  tessdataDir: string
  languages: string[]
}

export interface OcrManifestAsset {
  url: string
  sha256: string
  format: OcrAssetFormat
  bin: string
  libDir?: string
  tessdataDir: string
  languages: string[]
}

export interface OcrManifest {
  version: string
  assets: Record<string, OcrManifestAsset>
}

export const OCR_LANGUAGES: string[]

export type DependencyKind = 'system' | 'bundled' | 'unresolved'

export function assetKey(platform: string, arch: string): string

export function classifyDependency(resolvedPath: string | null): DependencyKind

export function releaseBaseUrl(version: string, repositoryBase?: string): string

export function buildManifest(
  version: string,
  baseUrl: string,
  entries: OcrManifestEntry[],
): OcrManifest

export function mergeManifests(version: string, manifests: OcrManifest[]): OcrManifest
