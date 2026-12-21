import { useCallback, useEffect, useState } from 'react'
import { getAccount, LOCAL_ACCOUNT, signOutAccount, type AccountInfo } from './api.js'

/**
 * Account data source for the shell. The standalone server answers with the
 * local user; a cloud deployment can replace `/api/account` without changing
 * the menu (plan/features drive which actions are enabled).
 */
export function useAccount() {
  const [account, setAccount] = useState<AccountInfo>(LOCAL_ACCOUNT)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    void getAccount()
      .then((next) => {
        if (!cancelled) setAccount(next)
      })
      .catch(() => {
        // Older/local servers may not expose /account; the local fallback keeps
        // the menu usable.
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const signOut = useCallback(async () => {
    await signOutAccount()
    setAccount(LOCAL_ACCOUNT)
  }, [])

  return { account, loading, signOut }
}
