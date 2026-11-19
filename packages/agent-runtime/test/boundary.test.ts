import { readFileSync, readdirSync } from 'node:fs'
import { expect, test } from 'vitest'

const sourceRoot = new URL('../src/', import.meta.url)

function sourceFiles(dir: URL = sourceRoot): URL[] {
  const entries = readdirSync(dir, { withFileTypes: true })
  return entries.flatMap((entry) => {
    const child = new URL(entry.name, dir)
    return entry.isDirectory()
      ? sourceFiles(new URL(`${entry.name}/`, dir))
      : entry.name.endsWith('.ts')
        ? [child]
        : []
  })
}

test('runtime source has no server, database, or object-storage dependency', () => {
  const forbidden = [
    "from 'fastify'",
    "from 'drizzle-orm",
    "from 'better-sqlite3'",
    "from '@dreamloom/server",
    "from '../../../apps/",
  ]
  const violations = sourceFiles().flatMap((file) => {
    const source = readFileSync(file, 'utf8')
    return forbidden
      .filter((specifier) => source.includes(specifier))
      .map((specifier) => `${file.pathname}: ${specifier}`)
  })
  expect(violations).toEqual([])
})
