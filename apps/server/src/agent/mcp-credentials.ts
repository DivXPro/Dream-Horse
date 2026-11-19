import { createHash, randomBytes } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { and, eq, gt, isNull, lte } from 'drizzle-orm'
import { AGENT_DELEGATION_TTL_MS, createAgentDelegationSigner } from '@dreamloom/agent-runtime/delegation'
import type { McpCredentials } from '@dreamloom/agent-runtime/mcp-credentials'
import type { Db } from '../db/index.js'
import { writeDbBatch } from '../db/index.js'
import { agentMcpCredentials, agentMcpOAuthRequests } from '../db/schema.js'

type RefreshGrant = typeof agentMcpCredentials.$inferSelect
type Scope = Pick<RefreshGrant, 'dramaId' | 'userId' | 'sessionId' | 'scopes'>

const refreshLifetime = 30 * 24 * 60 * 60 * 1000
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const validRefreshToken = (token: string | undefined): token is string =>
  typeof token === 'string' && /^dl_mcp_refresh_[A-Za-z0-9_-]{43}$/.test(token)

export class McpCredentialStore {
  private readonly sign: ReturnType<typeof createAgentDelegationSigner>

  constructor(private readonly db: Db, privateKey: KeyObject) {
    this.sign = createAgentDelegationSigner(privateKey)
  }

  async issue(scope: Scope) {
    const now = Date.now()
    const expiresAt = now + refreshLifetime
    const credentials = this.createCredentials(scope, now, expiresAt)
    await this.db.delete(agentMcpCredentials).where(lte(agentMcpCredentials.expiresAt, now))
    await this.db.insert(agentMcpCredentials).values({
      ...scope,
      expiresAt,
      refreshTokenHash: hash(credentials.refreshToken),
    })
    return credentials
  }

  async findRefreshGrant(token: string | undefined, dramaId: string | undefined, sessionId: string | undefined) {
    if (!validRefreshToken(token) || !dramaId || !sessionId) return null
    const [grant] = await this.db.select().from(agentMcpCredentials).where(and(
      eq(agentMcpCredentials.refreshTokenHash, hash(token)),
      eq(agentMcpCredentials.dramaId, dramaId),
      eq(agentMcpCredentials.sessionId, sessionId),
      isNull(agentMcpCredentials.oauthBinding),
      gt(agentMcpCredentials.expiresAt, Date.now()),
    ))
    return grant ?? null
  }

  async rotate(grant: RefreshGrant) {
    const now = Date.now()
    const { dramaId, userId, sessionId, scopes, expiresAt } = grant
    const credentials = this.createCredentials({ dramaId, userId, sessionId, scopes }, now, expiresAt)
    const [updated] = await this.db.update(agentMcpCredentials)
      .set({ refreshTokenHash: hash(credentials.refreshToken) })
      .where(and(
        eq(agentMcpCredentials.refreshTokenHash, grant.refreshTokenHash),
        eq(agentMcpCredentials.dramaId, dramaId),
        eq(agentMcpCredentials.userId, userId),
        eq(agentMcpCredentials.sessionId, sessionId),
        isNull(agentMcpCredentials.oauthBinding),
        gt(agentMcpCredentials.expiresAt, now),
      ))
      .returning({ refreshTokenHash: agentMcpCredentials.refreshTokenHash })
    return updated ? credentials : null
  }

  async issueOAuth(scope: Scope, codeHash: string, resource: string, refreshBinding: string | null) {
    const now = Date.now()
    const expiresAt = now + refreshLifetime
    const credentials = this.createCredentials({ ...scope, resource }, now, expiresAt)
    const consumed = await writeDbBatch(this.db,
      this.db.delete(agentMcpOAuthRequests).where(and(
        eq(agentMcpOAuthRequests.requestHash, codeHash),
        eq(agentMcpOAuthRequests.approved, true),
        gt(agentMcpOAuthRequests.expiresAt, now),
      )).returning({ requestHash: agentMcpOAuthRequests.requestHash }),
      refreshBinding ? [
        this.db.delete(agentMcpCredentials).where(lte(agentMcpCredentials.expiresAt, now)),
        this.db.insert(agentMcpCredentials).values({
          ...scope, expiresAt, oauthBinding: refreshBinding, oauthFamilyId: codeHash,
          refreshTokenHash: hash(credentials.refreshToken),
        }),
      ] : [],
    )
    return consumed ? credentials : null
  }

  async findOAuthRefreshGrant(token: string | undefined, binding: string, dramaId: string, sessionId: string) {
    if (!validRefreshToken(token)) return null
    const [grant] = await this.db.select().from(agentMcpCredentials).where(and(
      eq(agentMcpCredentials.refreshTokenHash, hash(token)),
      eq(agentMcpCredentials.oauthBinding, binding),
      eq(agentMcpCredentials.dramaId, dramaId),
      eq(agentMcpCredentials.sessionId, sessionId),
      gt(agentMcpCredentials.expiresAt, Date.now()),
    ))
    return grant ?? null
  }

  async rotateOAuth(grant: RefreshGrant, resource: string) {
    const { dramaId, userId, sessionId, scopes, expiresAt, oauthBinding, oauthFamilyId } = grant
    if (!oauthBinding || !oauthFamilyId) return null
    const now = Date.now()
    const credentials = this.createCredentials({ dramaId, userId, sessionId, scopes, resource }, now, expiresAt)
    const rotated = await writeDbBatch(this.db,
      this.db.update(agentMcpCredentials).set({ rotatedAt: now }).where(and(
        eq(agentMcpCredentials.refreshTokenHash, grant.refreshTokenHash),
        eq(agentMcpCredentials.oauthFamilyId, oauthFamilyId),
        isNull(agentMcpCredentials.rotatedAt),
        gt(agentMcpCredentials.expiresAt, now),
      )).returning({ refreshTokenHash: agentMcpCredentials.refreshTokenHash }),
      [this.db.insert(agentMcpCredentials).values({
        dramaId, userId, sessionId, scopes, expiresAt, oauthBinding, oauthFamilyId,
        refreshTokenHash: hash(credentials.refreshToken),
      })],
    )
    if (rotated) return credentials
    await this.db.delete(agentMcpCredentials).where(eq(agentMcpCredentials.oauthFamilyId, oauthFamilyId))
    return null
  }

  private createCredentials(scope: Scope & { resource?: string }, now: number, refreshTokenExpiresAt: number): McpCredentials {
    const accessTokenExpiresAt = Math.min(now + AGENT_DELEGATION_TTL_MS, refreshTokenExpiresAt)
    return {
      accessToken: this.sign('mcp-client', scope, now, accessTokenExpiresAt),
      accessTokenExpiresAt,
      refreshToken: `dl_mcp_refresh_${randomBytes(32).toString('base64url')}`,
      refreshTokenExpiresAt,
      tokenType: 'Bearer',
    }
  }
}
