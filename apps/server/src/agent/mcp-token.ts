import { createPrivateKey } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createAgentDelegationSigner } from '@dreamloom/agent-runtime/delegation'
import { LOCAL_USER_ID } from '../local-user.js'

const [dramaId, sessionId, userId = LOCAL_USER_ID] = process.argv.slice(2)
const keyFile = process.env['AGENT_DELEGATION_PRIVATE_KEY_FILE']
if (!dramaId || !sessionId || !userId || !keyFile || process.argv.length > 5) {
  console.error('Set AGENT_DELEGATION_PRIVATE_KEY_FILE and run agent:mcp-token <dramaId> <sessionId> [userId]')
  process.exit(1)
}

const sign = createAgentDelegationSigner(createPrivateKey(readFileSync(keyFile)))
console.log(sign('mcp-client', { dramaId, userId, sessionId }))
