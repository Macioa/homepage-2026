// The chat harness: imm_harness_ts set up for this site.
//   init     the prompt is saved under harness.run.prompt; the LLM reduction is off
//   start    a fresh context with the visitor's last 3 prompts and replies (harness.memory), then the prompt
//   loop     a tool call every turn; each data tool result is saved under harness.run.toolCalls[`tool(args)`];
//            a repeat of a succeeded call is refused, a repeat of a failed one runs again
//   tools    finish_and_reply, no_appropriate_tool (ends on the second), off_topic_question (fixed reply);
//            reset_context is handled but not offered (off in BUILTINS)
//   limit    9 tool calls, then the final reply is written
//   throttle a Gemini call waits for 2 free slots once the shared rate window is full (rateWindow.ts)
//   failure  a failed Supabase connection ends the run with a fixed reply; Gemini's usage limit locks Send
//            for 30 seconds; a timed-out or overloaded (503, after a 30 second wait) Gemini call is retried
//            twice, then the run moves to OpenRouter; ui.useBackupLlm sends every call there at once
//   after    a delivered run goes to Judy; an undelivered one is reported (telemetry.ts)

import { createHarness, createToolRegistry, builtinTools, type HarnessConfig } from 'imm_harness_ts'
import { DataAccessError } from '../connections/supabase'
import { JUDY } from '../judy'
import { DATA_ACCESS_REPLY } from '../prompts'
import { freshToken } from '../state/auth'
import { onNetworkError } from '../state/networkErrors'
import { reportUndelivered, type UndeliveredReason } from '../telemetry'
import { TOOLS, type AppContext } from '../tools'
import { geminiConnection, openRouterConnection } from './connections'
import { SITE_PROMPTS } from './prompts'
import { rateWindow } from './rateWindow'
import { harnessStore, type SiteStore } from './store'

// What the UI hears about a run: a cooldown wait starting or ending, and the move to the backup LLM.
export type RunEvents = { onCooldown: (cooling: boolean) => void; onFallback: () => void }

export const BUILTINS = { reset_context: false } as const

// The functional tools first, then the live data tools, as the model has always seen them.
const siteTools = () => createToolRegistry<AppContext>([...builtinTools(SITE_PROMPTS, BUILTINS), ...TOOLS.tools])

// The OpenRouter backup: a busy or overloaded free model is retried twice, 5 then 10 seconds later. A timeout isn't
// (the call already took up to 20 seconds). Gemini keeps the lib's defaults: 2 retries, 30 seconds after a 503.
export const BACKUP_RETRY = { retries: 2, cooldownMs: ({ attempt }: { attempt: number }) => attempt * 5_000, on: ['rate_limited', 'unavailable'] } as const

export function createSiteHarness(store: SiteStore, overrides: Partial<HarnessConfig<AppContext>> = {}) {
  return createHarness<AppContext>({
    connections: [geminiConnection(store), openRouterConnection(store)],
    tools: siteTools(),
    prompts: SITE_PROMPTS,
    builtins: BUILTINS,
    store: harnessStore(store),
    rateLimiter: rateWindow(store),
    toolContext: async () => ({ token: await freshToken(store.getState, store.dispatch), onError: onNetworkError(store.dispatch) }),
    isFatalToolError: error => error instanceof DataAccessError,
    failures: [{ name: 'data_access', match: error => error instanceof DataAccessError, reply: DATA_ACCESS_REPLY }],
    retry: { backup: BACKUP_RETRY },
    judges: [JUDY],
    events: {
      onUndelivered: ({ prompt, reason, error }) => reportUndelivered(prompt, reason as UndeliveredReason, error)
    },
    ...overrides
  })
}

const harnesses = new WeakMap<SiteStore, ReturnType<typeof createSiteHarness>>()

type HarnessInput = { prompt: string; store: SiteStore; signal: AbortSignal; events?: RunEvents }

export function runHarness({ prompt, store, signal, events }: HarnessInput) {
  const harness = harnesses.get(store) ?? createSiteHarness(store)
  harnesses.set(store, harness)
  return harness.run(prompt, { signal, events: events && { onCooldown: events.onCooldown, onFallback: () => events.onFallback() } })
}
