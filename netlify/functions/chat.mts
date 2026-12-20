// POST /api/chat { messages, tools?, toolChoice?, provider? } -> { message, text, toolCalls, model }, with the chat JWT as a
// Bearer token. One model call through imm_harness_ts's chat handler and a provider adapter (../llm.ts, Gemini by
// default); the tool loop runs in the browser (src/harness). API keys stay on the server. Every call checks the
// caller's JWT; a rate-limited provider's call does so by being logged in the shared rate window, which checks
// their JWT (../supabase.ts); a full window is refused.
// Errors answered here are tagged { error, source, timeout }: the provider's name for the model call, 'netlify' for
// the function's own work (the config, the token and rate window, reading the request and its messages and tools).

import { createChatHandler, errorResponse, STATUS, type ServerAdapter } from 'imm_harness_ts/server'
import { ADAPTERS, DEFAULT_PROVIDER } from '../llm.ts'
import { setSpanAttributes, withSentry } from '../sentry.ts'
import { logGeminiRequest, TokenRefusedError, verifyChatToken } from '../supabase.ts'

const SOURCE = 'netlify'
// Under netlify dev's 30-second function limit, so a stalled model call (or rate window log) is cancelled and
// answered here instead of the platform killing the function.
const MODEL_TIMEOUT_MS = 20_000
// The window's limit, the same USAGE_LIMIT the browser counts against (src/state/usage.ts).
const USAGE_LIMIT = 10

// Admits the call as the caller, logging it in the rate window if its provider counts there. No token is a 401,
// a window past USAGE_LIMIT a 429; a refused token throws (a 401, see admitErrorStatus).
async function admit(req: Request, adapter: ServerAdapter, signal: AbortSignal) {
  const authorization = req.headers.get('authorization')
  if (!authorization) return errorResponse('no chat token', SOURCE, STATUS.unauthorized)
  const calls = await (adapter.rateLimited ? logGeminiRequest : verifyChatToken)(authorization, signal)
  if (calls > USAGE_LIMIT) return errorResponse('usage limit reached', SOURCE, STATUS.usageLimit)
}

const handler = createChatHandler({
  adapters: ADAPTERS,
  defaultAdapter: DEFAULT_PROVIDER,
  timeoutMs: MODEL_TIMEOUT_MS,
  source: SOURCE,
  admit,
  admitErrorStatus: error => (error instanceof TokenRefusedError ? STATUS.unauthorized : STATUS.error),
  onReply: (reply, adapter) =>
    setSpanAttributes({
      'gen_ai.system': adapter.name,
      'gen_ai.request.model': adapter.model,
      'gen_ai.usage.input_tokens': reply.usage?.input ?? 0,
      'gen_ai.usage.output_tokens': reply.usage?.output ?? 0,
      'gen_ai.response.tool_calls': reply.toolCalls.length
    })
})

export const config = { path: '/api/chat', method: 'POST' }

export default withSentry('chat', handler)
