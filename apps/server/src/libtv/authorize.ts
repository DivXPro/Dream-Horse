import { createHash, randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, resolve } from 'node:path'
import { LIBTV_MCP_URL, record, text } from './client.js'
import { LIBTV_OAUTH_ISSUER, LIBTV_OAUTH_SCOPES, requestLibTVCredentials, writeLibTVCredentials } from './oauth.js'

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
    const response = await fetch(`${LIBTV_OAUTH_ISSUER}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'DreamLoom', redirect_uris: [redirectUri], response_types: ['code'],
        grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none', scope: LIBTV_OAUTH_SCOPES,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) throw new Error(`LibTV OAuth registration failed (HTTP ${response.status})`)
    clientId = text(record(await response.json())['client_id'])
    if (!clientId) throw new Error('LibTV did not return an OAuth client ID')
    const url = new URL(`${LIBTV_OAUTH_ISSUER}/authorize`)
    url.search = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: redirectUri,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      state, resource: LIBTV_MCP_URL, scope: LIBTV_OAUTH_SCOPES,
    }).toString()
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
