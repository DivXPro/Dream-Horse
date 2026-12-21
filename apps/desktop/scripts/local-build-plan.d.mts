export type BuildTarget = 'mac' | 'win'
export type NativeMode = 'compile' | 'prebuilt'

export interface BuildPlan {
  target: BuildTarget
  platform: 'darwin' | 'win32'
  arch: 'arm64' | 'x64'
  nativeMode: NativeMode
  builderArgs: string[]
}

export function resolveBuildPlan(options: {
  hostPlatform: string
  hostArch: string
  target?: BuildTarget
  arch?: 'arm64' | 'x64'
}): BuildPlan

export function isWindowsX64Binary(data: Uint8Array): boolean

export function isMachOBinaryForArch(data: Uint8Array, arch: 'arm64' | 'x64'): boolean

export function listReleaseIntermediates(names: string[]): string[]
