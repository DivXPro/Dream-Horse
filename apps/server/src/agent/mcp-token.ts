import { createPrivateKey } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createAgentDelegationSigner } from '@dreamloom/agent-runtime/delegation'
import { LOCAL_USER_ID } from '../local-user.js'

const args = process.argv.slice(2)
const cameraEditor = args.at(-1) === '--camera-editor'
if (cameraEditor) args.pop()
const [dramaId, sessionId, userId = LOCAL_USER_ID] = args
const keyFile = process.env['AGENT_DELEGATION_PRIVATE_KEY_FILE']
if (!dramaId || !sessionId || !userId || !keyFile || args.length > 3 || args.some(arg => arg.startsWith('--'))) {
  console.error('Set AGENT_DELEGATION_PRIVATE_KEY_FILE and run agent:mcp-token <dramaId> <sessionId> [userId] [--camera-editor]')
  process.exit(1)
}

const sign = createAgentDelegationSigner(createPrivateKey(readFileSync(keyFile)))
console.log(sign('mcp-client', { dramaId, userId, sessionId, ...(cameraEditor && { scopes: ['drama:write'] }) }))
