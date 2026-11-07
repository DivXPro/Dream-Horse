export interface NativeHelperCopy {
  from: string
  to: string
}

export interface VisionHelperBuild {
  source: string
  output: string
  archs: ['arm64', 'x86_64']
}

export interface NativeHelperBuildPlan {
  copy: NativeHelperCopy[]
  vision: VisionHelperBuild | null
}

export function helperBuildPlan(platform: string, pkgDir: string): NativeHelperBuildPlan
