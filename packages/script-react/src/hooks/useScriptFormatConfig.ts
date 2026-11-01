import { useEffect, useState } from 'react'
import type { ScriptFormatConfig, DramaSession } from '@dreamloom/script-core'

/** Subscribe to session changes (config lives in settings) and return it. */
export function useScriptFormatConfig(session: DramaSession): ScriptFormatConfig {
  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((value) => value + 1)), [session])
  void version
  return session.getFormatConfig()
}
