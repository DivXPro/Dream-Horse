import { expect, test } from 'vitest'
import { currentMacAppBundle, macInstallScript, windowsInstallScript } from '../src/install-update.js'

test('resolves the running macOS application bundle from the executable path', () => {
  expect(currentMacAppBundle('/Applications/DreamHorse.app/Contents/MacOS/DreamHorse'))
    .toBe('/Applications/DreamHorse.app')
  expect(() => currentMacAppBundle('C:\\DreamHorse\\DreamHorse.exe'))
    .toThrow(/application bundle/)
})

test('macOS helper waits for exit, swaps with rollback, and relaunches', () => {
  const script = macInstallScript()
  expect(script).toContain('while kill -0 "$pid"')
  expect(script).toContain('mv "$target" "$backup"')
  expect(script).toContain('mv "$staged" "$target"')
  expect(script).toContain('mv "$backup" "$target"')
  expect(script).toContain('/usr/bin/xattr -dr com.apple.quarantine')
  expect(script).toContain('/usr/bin/open "$target"')
})

test('Windows helper waits for exit, installs silently, and relaunches', () => {
  const script = windowsInstallScript()
  expect(script).toContain('Wait-Process -Id $WaitForPid')
  expect(script).toContain("-ArgumentList '/S' -Wait")
  expect(script).toContain('Start-Process -FilePath $ExecutablePath')
})
