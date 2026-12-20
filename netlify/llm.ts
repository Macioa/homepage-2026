// LLM provider adapters for the chat function: imm_harness_ts LangChain adapters. Each says which key it needs, how
// to build its model and how to read the HTTP status off its errors.

import { ChatGoogleGenerativeAI } from '@langchain/google-genai'
import { ChatOpenRouter } from '@langchain/openrouter'
import { langchainAdapter, requireEnv } from 'imm_harness_ts/langchain'
import type { ServerAdapter } from 'imm_harness_ts/server'
import { SUPABASE_ENV } from './supabase.ts'

export type ProviderName = 'gemini' | 'openrouter'

// No retries: LangChain would wait out a 429, so the usage limit would stall the run instead of reaching the browser.
const MAX_RETRIES = 0
const GEMINI_MODEL = 'gemini-3.1-flash-lite'
// Free models that passed every test question with this app's tools, best first (see docs/openrouter-model-tests.md).
// OpenRouter moves down the list only when one errors, is rate-limited or is down. Only :free models, so a fallback
// is never billed.
const OPENROUTER_MODELS = ['baidu/ernie-5.5-flash-preview:free']
const [OPENROUTER_MODEL] = OPENROUTER_MODELS

// Built per call: the constructors throw without a key, which would crash the function at load.
const key = (name: string) => process.env[name] ?? ''

export const ADAPTERS: Record<ProviderName, ServerAdapter> = {
  // rateLimited: its calls count in the shared rate window.
  gemini: langchainAdapter({
    name: 'gemini',
    model: GEMINI_MODEL,
    rateLimited: true,
    unavailable: requireEnv('GEMINI_API_KEY', ...SUPABASE_ENV),
    create: () => new ChatGoogleGenerativeAI({ model: GEMINI_MODEL, apiKey: key('GEMINI_API_KEY'), maxRetries: MAX_RETRIES }),
    status: error => (error as { status?: number }).status
  }),
  openrouter: langchainAdapter({
    name: 'openrouter',
    model: OPENROUTER_MODEL!,
    unavailable: requireEnv('OPENROUTER_API_KEY', ...SUPABASE_ENV),
    create: () =>
      new ChatOpenRouter({ model: OPENROUTER_MODEL!, models: OPENROUTER_MODELS, apiKey: key('OPENROUTER_API_KEY'), maxRetries: MAX_RETRIES, siteUrl: process.env.URL }),
    status: error => (error as { statusCode?: number }).statusCode
  })
}

export const DEFAULT_PROVIDER: ProviderName = 'gemini'
