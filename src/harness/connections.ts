// The model connections: Gemini (in the rate window) and the OpenRouter backup, both through the chat function
// (connections/gemini.ts), which records its own network errors and tells timeouts from Netlify's own failures.

import type { ErrorKind, ModelConnection } from 'imm_harness_ts'
import { callModel, ModelRateLimitedError, ModelTimeoutError, ModelUnavailableError, UsageLimitError, type ModelProvider, type ModelRequest } from '../connections/gemini'
import { DataAccessError } from '../connections/supabase'
import { TOKEN_NOT_READY } from '../prompts'
import { onNetworkError } from '../state/networkErrors'
import type { SiteStore } from './store'

export function classify(error: unknown): ErrorKind {
  if (error instanceof UsageLimitError) return 'usage_limit'
  if (error instanceof ModelTimeoutError) return 'timeout'
  if (error instanceof ModelUnavailableError) return 'unavailable'
  if (error instanceof ModelRateLimitedError) return 'rate_limited'
  return 'fatal'
}

// provider: left out for Gemini, the chat function's default.
function connection(store: SiteStore, name: ModelProvider, provider: ModelProvider | undefined, rateLimited: boolean): ModelConnection {
  return {
    name,
    rateLimited,
    classify,
    async call(request, { signal }) {
      const { token } = store.getState().auth
      if (!token) throw new DataAccessError(TOKEN_NOT_READY)
      const sent = (provider ? { ...request, provider } : request) as ModelRequest
      return callModel(sent, token, signal, onNetworkError(store.dispatch))
    }
  }
}

export const geminiConnection = (store: SiteStore) => connection(store, 'gemini', undefined, true)

export const openRouterConnection = (store: SiteStore) => connection(store, 'openrouter', 'openrouter', false)
