export type Vec3 = readonly [number, number, number]
export type Quaternion = readonly [number, number, number, number]

export interface Transform {
  readonly translation: Vec3
  readonly rotation: Quaternion
  readonly scale: Vec3
}

export interface Joint {
  readonly id: string
  readonly name: string
  readonly parentId: string | null
  readonly rest: Transform
}

export interface Skeleton {
  readonly joints: readonly Joint[]
}

export interface Diagnostic {
  readonly severity: 'error' | 'warning'
  readonly code: string
  readonly message: string
  readonly semantic?: string
}

export interface JointPair {
  readonly semantic: string
  readonly sourceId: string
  readonly targetId: string
}

export interface MappingResult {
  readonly pairs: readonly JointPair[]
  readonly diagnostics: readonly Diagnostic[]
}
