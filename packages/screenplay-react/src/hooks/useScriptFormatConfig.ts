import { useEffect, useState } from 'react'
import type { ScriptFormatConfig, WorkspaceSession } from '@dreamloom/screenplay-core'

/** Subscribe to session changes (config lives in settings) and return it. */
export function useScriptFormatConfig(session: WorkspaceSession): ScriptFormatConfig {
  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((value) => value + 1)), [session])
  void version
  return session.getFormatConfig()
}
