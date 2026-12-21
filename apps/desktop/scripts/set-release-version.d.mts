/** Parses a stable `vX.Y.Z` tag into its bare version; throws otherwise. */
export function parseReleaseTag(tag: string): string

/** Accepts a local build version with or without the leading `v`. */
export function parseLocalVersion(raw: string): string

export function resolveLocalBuildVersion(options: {
  cwd: string
  tag?: string
  version?: string
}): string | null

/** Writes `version` into the package.json at `pkgPath`, preserving other fields. */
export function stampPackageVersion(pkgPath: string, version: string): void
