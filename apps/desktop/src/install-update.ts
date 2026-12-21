import { execFile, spawn } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { ReleaseInstaller } from './release-update.js'

const execFileAsync = promisify(execFile)
const bundleIdentifier = 'com.dreamloom.app'

export type UpdateInstallation = {
  install(): Promise<void>
  discard(): Promise<void>
}

export function currentMacAppBundle(executable = process.execPath): string {
  const macos = dirname(executable)
  const contents = dirname(macos)
  const bundle = dirname(contents)
  if (basename(macos) !== 'MacOS' || basename(contents) !== 'Contents' || !bundle.endsWith('.app')) {
    throw new Error('The running app is not a macOS application bundle')
  }
  return bundle
}

export function macInstallScript(): string {
  return `#!/bin/sh
set -u
pid="$1"
target="$2"
staged="$3"
stage="$4"
backup="$target.dreamhorse-backup-$$"

while kill -0 "$pid" 2>/dev/null; do
  sleep 0.2
done

if ! mv "$target" "$backup"; then
  /usr/bin/open "$target" >/dev/null 2>&1 || true
  exit 1
fi

if mv "$staged" "$target"; then
  /usr/bin/xattr -dr com.apple.quarantine "$target" >/dev/null 2>&1 || true
  rm -rf "$backup"
  rm -rf "$stage"
  /usr/bin/open "$target"
  exit 0
fi

rm -rf "$target"
if mv "$backup" "$target"; then
  /usr/bin/open "$target" >/dev/null 2>&1 || true
fi
exit 1
`
}

export function windowsInstallScript(): string {
  return `param(
  [Parameter(Mandatory = $true)][int]$WaitForPid,
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [Parameter(Mandatory = $true)][string]$ExecutablePath,
  [Parameter(Mandatory = $true)][string]$ExpectedVersion
)
$ErrorActionPreference = 'Stop'
try {
  Wait-Process -Id $WaitForPid -ErrorAction SilentlyContinue
  $installer = Start-Process -FilePath $InstallerPath -ArgumentList '--updated', '/S' -Wait -PassThru
  if ($installer.ExitCode -ne 0) {
    throw "安装程序退出码为 $($installer.ExitCode)。"
  }
  $info = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($ExecutablePath)
  $installedVersion = '{0}.{1}.{2}' -f $info.ProductMajorPart, $info.ProductMinorPart, $info.ProductBuildPart
  if ($installedVersion -ne $ExpectedVersion) {
    throw "安装后的版本为 $installedVersion，预期为 $ExpectedVersion。"
  }
  Start-Process -FilePath $ExecutablePath
} catch {
  $message = $_.Exception.Message
  try {
    $message | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'install-error.log') -Encoding UTF8
  } catch {}
  try { Start-Process -FilePath $ExecutablePath } catch {}
  Add-Type -AssemblyName System.Windows.Forms
  [void][System.Windows.Forms.MessageBox]::Show(
    "$message\`r\`n\`r\`n请退出梦马后运行安装包：\`r\`n$InstallerPath",
    '梦马更新失败', 'OK', 'Error')
  exit 1
}
`
}

async function plistValue(plist: string, key: string): Promise<string> {
  const { stdout } = await execFileAsync('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])
  return stdout.trim()
}

async function findAppBundle(directory: string): Promise<string> {
  const matches: string[] = []
  async function visit(current: string): Promise<void> {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const path = join(current, entry.name)
      if (entry.name.endsWith('.app')) {
        matches.push(path)
        if (matches.length > 1) throw new Error('Update archive contains more than one application bundle')
      } else {
        await visit(path)
      }
    }
  }
  await visit(directory)
  const bundle = matches[0]
  if (!bundle) throw new Error('Update archive does not contain an application bundle')
  return bundle
}

async function validateMacBundle(bundle: string, expectedVersion: string): Promise<void> {
  const plist = join(bundle, 'Contents', 'Info.plist')
  const [identifier, version, executable] = await Promise.all([
    plistValue(plist, 'CFBundleIdentifier'),
    plistValue(plist, 'CFBundleShortVersionString'),
    plistValue(plist, 'CFBundleExecutable'),
  ])
  if (identifier !== bundleIdentifier) throw new Error(`Unexpected application bundle identifier: ${identifier}`)
  if (version !== expectedVersion) throw new Error(`Unexpected application version: ${version}`)
  const executableFile = await stat(join(bundle, 'Contents', 'MacOS', executable)).catch(() => null)
  if (!executableFile?.isFile()) throw new Error('Update archive does not contain a valid application executable')
}

async function spawnHelper(command: string, args: string[], cwd?: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

async function prepareMacInstallation(
  archive: string,
  candidate: ReleaseInstaller,
  stage: string,
): Promise<UpdateInstallation> {
  const payload = join(stage, 'payload')
  const script = join(stage, 'install.sh')
  await mkdir(payload)
  await execFileAsync('/usr/bin/ditto', ['-x', '-k', archive, payload])
  const staged = await findAppBundle(payload)
  await validateMacBundle(staged, candidate.version)
  const target = currentMacAppBundle()
  await writeFile(script, macInstallScript(), { mode: 0o700 })
  await chmod(script, 0o700)

  let started = false
  return {
    async install() {
      if (started) return
      started = true
      await spawnHelper('/bin/sh', [script, String(process.pid), target, staged, stage])
    },
    async discard() {
      if (!started) await rm(stage, { recursive: true, force: true })
    },
  }
}

async function prepareWindowsInstallation(
  archive: string,
  candidate: ReleaseInstaller,
  stage: string,
): Promise<UpdateInstallation> {
  const script = join(stage, 'install.ps1')
  await writeFile(script, `\uFEFF${windowsInstallScript()}`, { encoding: 'utf8' })
  const powershell = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )

  let started = false
  return {
    async install() {
      if (started) return
      started = true
      await spawnHelper(powershell, [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-File',
        script,
        '-WaitForPid',
        String(process.pid),
        '-InstallerPath',
        archive,
        '-ExecutablePath',
        process.execPath,
        '-ExpectedVersion',
        candidate.version,
      ], stage)
    },
    async discard() {
      if (!started) await rm(stage, { recursive: true, force: true })
    },
  }
}

export async function prepareUpdateInstallation(
  archive: string,
  candidate: ReleaseInstaller,
  platform = process.platform,
): Promise<UpdateInstallation> {
  const stage = await mkdtemp(join(tmpdir(), 'dreamhorse-update-install-'))
  try {
    if (platform === 'darwin') return await prepareMacInstallation(archive, candidate, stage)
    if (platform === 'win32') return await prepareWindowsInstallation(archive, candidate, stage)
    throw new Error(`Automatic updates are not supported on ${platform}`)
  } catch (error) {
    await rm(stage, { recursive: true, force: true })
    throw error
  }
}
