import {
  createLocalEditClient,
  createSharedClient,
  createSharedEditBus,
  createAgentEditApi,
  createDelegatedAgentApi,
  sharedHttp,
  sharedCapabilities,
  sharedTargets,
  scanAssetHealth,
  upgradeSharedScene,
  type SharedClient,
  type SharedDomainContext,
  type SharedTransport,
  type SharedResult,
  type AssetIssue,
} from '@dreamerbird/workbench/collaboration'

export type {SharedClient, SharedDomainContext, SharedTransport, SharedResult, AssetIssue}

/** Refuse activation until every referenced asset can be resolved and the scene validates. */
export class StageMigrationError extends Error {
  constructor(readonly issues: AssetIssue[]) {
    super('Scene contains unresolved or invalid assets')
    this.name = 'StageMigrationError'
  }
}

export function prepareStageMigration(state: unknown, context?: SharedDomainContext): unknown {
  const issues = scanAssetHealth(state, context)
  if (issues.length) throw new StageMigrationError(issues)
  const upgraded = upgradeSharedScene(state, context)
  const remaining = scanAssetHealth(upgraded, context)
  if (remaining.length) throw new StageMigrationError(remaining)
  return upgraded
}

/** Preserve the SDK's typed protocol and its binary import handling. */
export function createStageTransport(
  send: SharedTransport['send'],
  subscribe?: NonNullable<SharedTransport['subscribe']>,
): SharedTransport {
  return subscribe ? {send, subscribe} : {send}
}

export function createRemoteStageTransport(options: {
  url: string
  token: string
  sessionId: string
  timeoutMs?: number
}): SharedTransport {
  // The host exposes polling and a separate event endpoint, not the SDK WebSocket.
  const transport = sharedHttp(options.url, options.token, options.sessionId, options.timeoutMs)
  return {send: transport.send}
}

export interface StageSession {
  client: SharedClient
  commands: ReturnType<typeof createAgentEditApi>
  agent: ReturnType<typeof createDelegatedAgentApi>
  capabilities: typeof sharedCapabilities
  targets(): ReturnType<typeof sharedTargets>
  assetHealth(): AssetIssue[]
  join(): ReturnType<SharedClient['join']>
  close(): ReturnType<SharedClient['close']>
  recover(): ReturnType<SharedClient['recover']>
  receipt(id: string): ReturnType<SharedClient['receipt']>
}

/** The same facade is used for local and remote clients; all writes still go through the SDK. */
export function createStageSession(client: SharedClient, context?: SharedDomainContext): StageSession {
  const bus = createSharedEditBus(client)
  const commands = createAgentEditApi(bus)
  return {
    client,
    commands,
    agent: createDelegatedAgentApi(client),
    capabilities: sharedCapabilities,
    targets() {
      const snapshot = client.view().snapshot
      if (!snapshot) throw new Error('Join the scene before observing')
      return sharedTargets(snapshot.state, context, client.view().status?.access.propertyKeys)
    },
    assetHealth() {
      const snapshot = client.view().snapshot
      if (!snapshot) throw new Error('Join the scene before observing')
      return scanAssetHealth(snapshot.state, context)
    },
    join: () => client.join(),
    close: () => client.close(),
    recover: () => client.recover(),
    receipt: (id: string) => client.receipt(id),
  }
}

export function createLocalStageSession(options: Parameters<typeof createLocalEditClient>[0]): StageSession {
  return createStageSession(createLocalEditClient(options), options.domainContext)
}

export function createRemoteStageSession(options: {
  transport: SharedTransport
  pollMs?: number
  domainContext?: SharedDomainContext
}): StageSession {
  const client = createSharedClient({
    transport: options.transport,
    ...(options.pollMs === undefined ? {} : {pollMs: options.pollMs}),
  })
  return createStageSession(client, options.domainContext)
}
