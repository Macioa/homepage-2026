// The shared Gemini rate window (state/usage.ts) as imm_harness_ts's RateLimiter. Before each Gemini call the
// window is reread from Supabase; once it is full the call waits until FREE_SLOTS slots are free. A usage limit
// locks Send, and no timed-out call is retried while it is locked.

import { slotsFreeAt, type RateLimiter } from 'imm_harness_ts'
import { DataAccessError } from '../connections/supabase'
import { TOKEN_NOT_READY } from '../prompts'
import { fetchGeminiUsage, lockSend, selectActiveCalls, selectSendLocked, USAGE_LIMIT } from '../state/usage'
import type { SiteStore } from './store'

const FREE_SLOTS = 2

export function rateWindow({ dispatch, getState }: SiteStore): RateLimiter {
  return {
    // The window is read with the chat JWT from Supabase, so a failed read is a failed Supabase connection.
    async refresh() {
      if (!getState().auth.token) throw new DataAccessError(TOKEN_NOT_READY)
      try {
        await dispatch(fetchGeminiUsage()).unwrap()
      } catch (error) {
        throw new DataAccessError((error as Error).message)
      }
    },
    waitUntil: now => {
      const expiries = selectActiveCalls(getState(), now).map(({ expiresAt }) => expiresAt).sort((a, b) => a - b)
      return slotsFreeAt(expiries, USAGE_LIMIT, FREE_SLOTS)
    },
    isLocked: now => selectSendLocked(getState(), now),
    lock: () => void dispatch(lockSend())
  }
}
