import { generateKeyPairSync } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { CameraAgentExecutor, CameraAgentScope } from '@dreamloom/script-core/camera-agent'
import { createCameraProcessHost, type CameraProcessMessage } from './agent-camera-process.js'

export type AgentProcessSetup = {
  systemOrigin: string
  dataDir: string
  skillsDir: string
  agentPluginsDir?: string
  creativeSkills?: { bundledDir: string; editableDir?: string }
  delegationPublicKey: string
}

type AgentChild = {
  once(event: 'spawn', listener: () => void): unknown
  once(event: 'exit', listener: (code: number) => void): unknown
  on(event: 'error', listener: () => void): unknown
  on(event: 'message', listener: (message: unknown) => void): unknown
  postMessage(message: AgentProcessSetup | CameraProcessMessage): void
  kill(): boolean
}

export type ForkDesktopAgent = (env: Record<string, string>) => AgentChild

const STARTUP_TIMEOUT_MS = 10_000
const SHUTDOWN_TIMEOUT_MS = 5_000
const MAX_RESTARTS = 2
const RESTART_DELAY_MS = 500

export function createDesktopAgentProcess(fork: () => AgentChild) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  let running: { stop(): void; exited: Promise<void>; camera: ReturnType<typeof createCameraProcessHost> } | undefined
  let origin: Promise<URL | undefined> | undefined
  let restartTimer: ReturnType<typeof setTimeout> | undefined
  let restarts = 0
  let closed = false
  let closing: Promise<void> | undefined

  function restart(setup: AgentProcessSetup) {
    if (closed || restarts >= MAX_RESTARTS) return
    restarts += 1
    restartTimer = setTimeout(() => launch(setup), RESTART_DELAY_MS * restarts)
  }

  function launch(setup: AgentProcessSetup) {
    if (closed) return
    let child: AgentChild
    try {
      child = fork()
    } catch (error) {
      console.error('[desktop-agent] Unable to start the Agent process:', error)
      restart(setup)
      return
    }

    let resolveOrigin!: (value: URL | undefined) => void
    let resolveExit!: () => void
    origin = new Promise((resolve) => { resolveOrigin = resolve })
    const exited = new Promise<void>((resolve) => { resolveExit = resolve })
    const camera = createCameraProcessHost((message) => child.postMessage(message))
    let stopping = false
    const startupTimer = setTimeout(() => {
      console.error('[desktop-agent] Agent process did not report readiness')
      stop()
    }, STARTUP_TIMEOUT_MS)

    function unpublish() {
      clearTimeout(startupTimer)
      camera.close()
      origin = undefined
      resolveOrigin(undefined)
    }

    function stop() {
      if (stopping) return
      stopping = true
      unpublish()
      child.kill()
    }

    running = { stop, exited, camera }
    child.once('spawn', () => {
      if (stopping) child.kill()
      else child.postMessage(setup)
    })
    child.on('message', (message) => {
      if (stopping || !message || typeof message !== 'object') return
      if (!('port' in message)) {
        void camera.receive(message).catch(stop)
        return
      }
      const { port } = message
      if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return
      clearTimeout(startupTimer)
      resolveOrigin(new URL(`http://127.0.0.1:${port}`))
    })
    child.on('error', stop)
    child.once('exit', (code) => {
      stopping = true
      unpublish()
      running = undefined
      resolveExit()
      if (closed) return
      console.warn('[desktop-agent] Agent process exited:', code)
      restart(setup)
    })
  }

  async function shutdown() {
    closed = true
    clearTimeout(restartTimer)
    if (!running) return
    const { stop, exited } = running
    stop()
    await Promise.race([exited, delay(SHUTDOWN_TIMEOUT_MS, undefined, { ref: false })])
  }

  return {
    remoteAgent: {
      origin: () => origin,
      privateKey,
      useSystemProviders: true,
      openCameraTurn: (scope: CameraAgentScope, execute: CameraAgentExecutor) => running?.camera.openCameraTurn(scope, execute),
      isCameraTurnActive: (id: string, scope: CameraAgentScope) => running?.camera.isCameraTurnActive(id, scope) ?? false,
    },
    start(setup: Omit<AgentProcessSetup, 'delegationPublicKey'>) {
      launch({ ...setup, delegationPublicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() })
    },
    close: () => closing ??= shutdown(),
  }
}
