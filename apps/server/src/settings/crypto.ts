import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const KEY_BYTES = 32
const IV_BYTES = 12
const VERSION = 'v1'

export const SETTINGS_KEY_ENV = 'PROVIDER_SETTINGS_KEY'

function decodeKey(value: string, source: string): Buffer {
  const key = Buffer.from(value.trim(), 'base64')
  if (key.length !== KEY_BYTES) {
    throw new Error(`${source} must be a base64-encoded 32-byte key`)
  }
  return key
}

/**
 * Resolve the at-rest key for provider settings.
 *
 * Priority: PROVIDER_SETTINGS_KEY env → the key file beside the sqlite db →
 * a fresh random key written with 0600. Passing no path (in-memory databases)
 * creates an ephemeral key so tests don't touch the checkout.
 */
export function loadSettingsKey(path?: string): Buffer {
  const fromEnv = process.env[SETTINGS_KEY_ENV]
  if (fromEnv) return decodeKey(fromEnv, SETTINGS_KEY_ENV)

  if (!path) return randomBytes(KEY_BYTES)
  if (existsSync(path)) return decodeKey(readFileSync(path, 'utf8'), path)

  const key = randomBytes(KEY_BYTES)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${key.toString('base64')}\n`, { mode: 0o600 })
  return key
}

/** AES-256-GCM; payload format: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptSettings(key: Buffer, value: unknown): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ])
  const tag = cipher.getAuthTag()
  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.')
}

export function decryptSettings(key: Buffer, payload: string): unknown {
  const [version, ivRaw, tagRaw, ciphertextRaw] = payload.split('.')
  if (version !== VERSION || !ivRaw || !tagRaw || !ciphertextRaw) {
    throw new Error('unsupported provider settings payload')
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivRaw, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagRaw, 'base64url'))
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ciphertextRaw, 'base64url')),
    decipher.final(),
  ])
  return JSON.parse(plaintext.toString('utf8'))
}
