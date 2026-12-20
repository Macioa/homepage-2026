// Test helpers: a real redux store whose auth, ui and usage state the test sets directly, with every dispatched
// action recorded; and model replies. The model itself is mocked in each test (connections/gemini callModel).

import { configureStore, type UnknownAction } from '@reduxjs/toolkit'
import type { ModelReply, ToolCall } from '../connections/gemini'
import type { AppDispatch, RootState } from '../state'
import { harnessReducer } from '../state/harness'
import { networkErrorHistoryReducer } from '../state/networkErrors'
import type { UsedCall } from '../state/usage'
import type { SiteStore } from './store'

export type Live = { token: string | null; useBackupLlm: boolean; used: UsedCall[]; lockedUntil: number }

export function testStore(live: Live) {
  const actions: UnknownAction[] = []
  const real = configureStore({ reducer: { harness: harnessReducer, networkErrorHistory: networkErrorHistoryReducer } })
  const dispatch = ((action: unknown) => {
    if (typeof action === 'object') actions.push(action as UnknownAction)
    return real.dispatch(action as UnknownAction)
  }) as AppDispatch
  const getState = () =>
    ({
      ...real.getState(),
      auth: { token: live.token, expiresAt: Number.MAX_SAFE_INTEGER },
      ui: { ready: true, useBackupLlm: live.useBackupLlm, view: 'chat' },
      usage: { used: live.used, lockedUntil: live.lockedUntil }
    }) as unknown as RootState
  const store: SiteStore = { dispatch, getState, subscribe: real.subscribe }
  // Tells subscribers the live state changed (as a real dispatch would).
  const notify = () => real.dispatch({ type: 'test/notify' })
  return { store, actions, notify, state: () => real.getState().harness }
}

let ids = 0
export const call = (name: string, args: Record<string, unknown> = {}): ToolCall => ({ id: String(ids++), name, args })
export const turn = (...toolCalls: ToolCall[]): ModelReply => ({ message: { type: 'ai', data: {} }, text: '', toolCalls, model: 'm' })
export const finalText = (text: string): ModelReply => ({ message: { type: 'ai', data: {} }, text, toolCalls: [], model: 'm' })
export const finish = (reply: string) => turn(call('finish_and_reply', { reply }))

// `count` calls in the window, the first expiring in 1s, the next in 2s, and so on.
export const fillWindow = (count: number): UsedCall[] =>
  Array.from({ length: count }, (_, i) => ({ id: i, sentAt: Date.now(), expiresAt: Date.now() + (i + 1) * 1000 }))
