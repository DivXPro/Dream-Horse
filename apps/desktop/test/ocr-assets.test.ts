import { expect, test } from 'vitest'
import { assetKey, buildManifest, classifyDependency, releaseBaseUrl } from '../scripts/build-ocr-assets.mjs'

test('maps platforms to stable asset keys', () => {
  expect(assetKey('darwin', 'arm64')).toBe('darwin-arm64')
  expect(assetKey('darwin', 'x64')).toBe('darwin-x64')
  expect(assetKey('win32', 'x64')).toBe('win32-x64')
})

test('builds a manifest with absolute release URLs and checksums', () => {
  const manifest = buildManifest('1', 'https://example.test/ocr-runtime-v1', [
    { key: 'win32-x64', file: 'tesseract-win32-x64.zip', sha256: 'a'.repeat(64), format: 'zip', bin: 'tesseract.exe', libDir: '.', tessdataDir: 'tessdata', languages: ['eng', 'chi_sim'] },
  ])
  expect(manifest.assets['win32-x64']).toMatchObject({ url: 'https://example.test/ocr-runtime-v1/tesseract-win32-x64.zip', sha256: 'a'.repeat(64), languages: ['eng', 'chi_sim'] })
})

test('defaults to the public download repository', () => {
  expect(releaseBaseUrl('1')).toBe(
    'https://github.com/DivXPro/Dream-Horse/releases/download/ocr-runtime-v1',
  )
})

test('classifies system, bundled and unresolved dylib dependencies', () => {
  expect(classifyDependency('/usr/lib/libz.1.dylib')).toBe('system')
  expect(classifyDependency('/System/Library/Frameworks/Accelerate.framework/Versions/A/Accelerate')).toBe('system')
  expect(classifyDependency('/opt/homebrew/opt/leptonica/lib/libleptonica.6.dylib')).toBe('bundled')
  expect(classifyDependency('/usr/local/opt/tesseract/lib/libtesseract.5.dylib')).toBe('bundled')
  expect(classifyDependency(null)).toBe('unresolved')
})
