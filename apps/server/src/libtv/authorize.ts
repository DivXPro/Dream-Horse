import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, resolve } from 'node:path'
import { LIBTV_MCP_URL } from './client.js'
import {
  libtvAuthorizeUrl,
  registerLibTVOAuthClient,
  requestLibTVCredentials,
  writeLibTVCredentials,
} from './oauth.js'

async function authorize(): Promise<void> {
  const file = process.env['LIBTV_OAUTH_FILE']?.trim()
  if (!file) throw new Error('Set LIBTV_OAUTH_FILE to the path where DreamLoom should save the LibTV connection.')
  const path = resolve(file)
  await mkdir(dirname(path), { recursive: true })
  const verifier = randomBytes(48).toString('base64url')
  const state = randomBytes(32).toString('base64url')
  let clientId: string | undefined
  let redirectUri: string | undefined
  let receiving = false
  let finish: (error?: Error) => void = () => {}
  const server = createServer(async (request, response) => {
    const callback = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (callback.pathname !== '/callback' || callback.searchParams.get('state') !== state) {
      response.writeHead(400).end('Invalid LibTV callback.')
      return
    }
    if (!clientId || !redirectUri || receiving) {
      response.writeHead(409).end('This LibTV authorization is unavailable.')
      return
    }
    receiving = true
    try {
      const code = callback.searchParams.get('code')
      if (!code) throw new Error('LibTV authorization was declined.')
      const credentials = await requestLibTVCredentials(clientId, {
        grant_type: 'authorization_code', code, redirect_uri: redirectUri,
        code_verifier: verifier, resource: LIBTV_MCP_URL,
      })
      await writeLibTVCredentials(path, credentials)
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        .end('LibTV 授权完成。可以关闭此页面。')
      finish()
    } catch (error) {
      response.writeHead(502, { 'Cache-Control': 'no-store' }).end('LibTV authorization failed. Check the DreamLoom terminal.')
      finish(error instanceof Error ? error : new Error('LibTV authorization failed'))
    }
  })
  await new Promise<void>((ready, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', ready)
  })
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Could not open the LibTV callback')
    redirectUri = `http://127.0.0.1:${address.port}/callback`
    clientId = await registerLibTVOAuthClient(redirectUri)
    const url = libtvAuthorizeUrl({ clientId, redirectUri, verifier, state })
    await new Promise<void>((done, reject) => {
      const timeout = setTimeout(() => finish(new Error('LibTV authorization timed out')), 10 * 60_000)
      finish = (error) => {
        clearTimeout(timeout)
        if (error) reject(error)
        else done()
      }
      console.log(`Open this URL to authorize DreamLoom with LibTV:\n${url}`)
    })
    console.log('LibTV connection saved. Restart DreamLoom to load the connection.')
  } finally {
    server.close()
  }
}

authorize().catch((error: Error) => {
  console.error(error.message)
  process.exitCode = 1
})
