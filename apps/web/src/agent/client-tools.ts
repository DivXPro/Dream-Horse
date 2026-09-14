import type { AppRuntime } from '../runtime.js'

/**
 * Execute a client-side (script document) tool against the live workspace.
 * Task 10 implements the executors; unknown tools reject so the LLM gets an
 * error output instead of a hang.
 */
export async function dispatchClientToolCall(
  _runtime: AppRuntime,
  toolName: string,
  _input: unknown,
): Promise<unknown> {
  throw new Error(`unknown client tool: ${toolName}`)
}
