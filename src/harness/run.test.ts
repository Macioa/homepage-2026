// @vitest-environment jsdom
// The model call pipeline as this site sets it up (harness/index.ts over imm_harness_ts): a timed-out Gemini call is
// retried up to 2 times, each attempt rereading the rate window first; no retry once the window is locked, and none
// for other errors. An overloaded Gemini (503) is retried the same way after a 30 second wait. After 3 failed Gemini
// requests the run moves to OpenRouter. The cooldown notice is on during a wait and off once a request succeeds.
// Once the window is full a call waits until 2 slots are free (the window is reread after each wait).

import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { callModel, ModelRateLimitedError, ModelTimeoutError, ModelUnavailableError, UsageLimitError } from '../connections/gemini'
import { DataAccessError } from '../connections/supabase'
import { USAGE_LIMIT, fetchGeminiUsage, lockSend } from '../state/usage'
import { createSiteHarness, type RunEvents } from '.'
import { call, fillWindow, finish, testStore, turn, type Live } from './test-helpers'

vi.mock('../connections/gemini', async importOriginal => ({ ...(await importOriginal<object>()), callModel: vi.fn() }))
vi.mock('../state/usage', async importOriginal => ({
  ...(await importOriginal<object>()),
  fetchGeminiUsage: vi.fn(() => () => ({ unwrap: async () => {} }))
}))
vi.mock('../judy', async importOriginal => {
  const judy = await importOriginal<typeof import('../judy')>()
  return { ...judy, JUDY: { ...judy.JUDY, judge: vi.fn() } }
})
vi.mock('../telemetry', () => ({ reportUndelivered: vi.fn() }))

const model = vi.mocked(callModel)
const reads = () => vi.mocked(fetchGeminiUsage).mock.calls.length
const providers = () => model.mock.calls.map(([sent]) => sent.provider)
const done = finish('done')

let live: Live
let t: ReturnType<typeof testStore>

beforeEach(() => {
  live = { token: 'token', useBackupLlm: false, used: [], lockedUntil: 0 }
  t = testStore(live)
  model.mockReset()
  vi.mocked(fetchGeminiUsage).mockClear()
})

afterEach(() => {
  vi.useRealTimers()
})

const run = (signal = new AbortController().signal, events?: RunEvents) =>
  createSiteHarness(t.store).run('q', { signal, events: events && { onCooldown: events.onCooldown, onFallback: () => events.onFallback() } })

const enableBackup = () => {
  live.useBackupLlm = true
  t.notify()
}

test('retries a timeout and rereads the window for every attempt', async () => {
  model.mockRejectedValueOnce(new ModelTimeoutError('t')).mockRejectedValueOnce(new ModelTimeoutError('t')).mockResolvedValueOnce(done)
  await expect(run()).resolves.toBe('done')
  expect(model).toHaveBeenCalledTimes(3)
  expect(reads()).toBe(3)
})

test('three failed Gemini requests fall back to OpenRouter', async () => {
  model.mockRejectedValueOnce(new ModelTimeoutError('t')).mockRejectedValueOnce(new ModelTimeoutError('t')).mockRejectedValueOnce(new ModelTimeoutError('t')).mockResolvedValueOnce(done)
  await expect(run()).resolves.toBe('done')
  expect(providers()).toEqual([undefined, undefined, undefined, 'openrouter'])
})

test('the rest of the run stays on OpenRouter', async () => {
  model
    .mockRejectedValueOnce(new ModelTimeoutError('t'))
    .mockRejectedValueOnce(new ModelTimeoutError('t'))
    .mockRejectedValueOnce(new ModelTimeoutError('t'))
    .mockResolvedValueOnce(turn(call('no_appropriate_tool')))
    .mockResolvedValueOnce(done)
  await run()
  expect(providers()).toEqual([undefined, undefined, undefined, 'openrouter', 'openrouter'])
})

test('gives up when the fallback fails too', async () => {
  model.mockRejectedValue(new ModelTimeoutError('t'))
  await expect(run()).rejects.toBeInstanceOf(ModelTimeoutError)
  expect(providers()).toEqual([undefined, undefined, undefined, 'openrouter'])
})

test('the cooldown notice is on during a 503 wait and off after success', async () => {
  vi.useFakeTimers()
  const onCooldown = vi.fn()
  const onFallback = vi.fn()
  model.mockRejectedValueOnce(new ModelUnavailableError('503')).mockResolvedValueOnce(done)
  const result = run(undefined, { onCooldown, onFallback })
  await vi.advanceTimersByTimeAsync(1)
  expect(onCooldown.mock.calls).toEqual([[true]])
  await vi.advanceTimersByTimeAsync(30_000)
  await result
  expect(onCooldown.mock.calls).toEqual([[true], [false]])
  expect(onFallback).not.toHaveBeenCalled()
})

test('useBackupLlm sends every call to OpenRouter, outside the rate window', async () => {
  live.useBackupLlm = true
  live.used = fillWindow(USAGE_LIMIT)
  model.mockResolvedValue(done)
  await run()
  expect(providers()).toEqual(['openrouter'])
  expect(reads()).toBe(0)
})

test('choosing the backup ends a 503 wait at once', async () => {
  vi.useFakeTimers()
  model.mockRejectedValueOnce(new ModelUnavailableError('503')).mockResolvedValueOnce(done)
  const result = run()
  await vi.advanceTimersByTimeAsync(1000)
  enableBackup()
  await expect(result).resolves.toBe('done')
  expect(providers()).toEqual([undefined, 'openrouter'])
})

test('choosing the backup ends a full-window wait at once', async () => {
  vi.useFakeTimers()
  live.used = fillWindow(USAGE_LIMIT)
  model.mockResolvedValue(done)
  const result = run()
  await vi.advanceTimersByTimeAsync(100)
  enableBackup()
  await expect(result).resolves.toBe('done')
  expect(providers()).toEqual(['openrouter'])
})

test('the fallback tells the UI once, and skips the rate window', async () => {
  const onCooldown = vi.fn()
  const onFallback = vi.fn()
  model
    .mockRejectedValueOnce(new ModelTimeoutError('t'))
    .mockRejectedValueOnce(new ModelTimeoutError('t'))
    .mockRejectedValueOnce(new ModelTimeoutError('t'))
    .mockImplementationOnce(async () => {
      // A full window would make a rate-limited call wait.
      live.used = fillWindow(USAGE_LIMIT)
      return turn(call('no_appropriate_tool'))
    })
    .mockResolvedValueOnce(done)
  await run(undefined, { onCooldown, onFallback })
  expect(onFallback).toHaveBeenCalledTimes(1)
  expect(providers()).toEqual([undefined, undefined, undefined, 'openrouter', 'openrouter'])
  expect(reads()).toBe(3)
})

test('no retry once the rate window is locked', async () => {
  live.lockedUntil = Date.now() + 60_000
  model.mockRejectedValue(new ModelTimeoutError('t'))
  await expect(run()).rejects.toBeInstanceOf(ModelTimeoutError)
  expect(model).toHaveBeenCalledTimes(1)
})

test('no retry for other errors', async () => {
  model.mockRejectedValue(new Error('bad'))
  await expect(run()).rejects.toThrow('bad')
  expect(model).toHaveBeenCalledTimes(1)
})

test('an overloaded Gemini is retried after 30 seconds, each attempt rereading the window', async () => {
  vi.useFakeTimers()
  model.mockRejectedValueOnce(new ModelUnavailableError('503')).mockResolvedValueOnce(done)
  const result = run()
  await vi.advanceTimersByTimeAsync(29_999)
  expect(model).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  await expect(result).resolves.toBe('done')
  expect(model).toHaveBeenCalledTimes(2)
  expect(reads()).toBe(2)
})

test('an overloaded Gemini falls back after 2 waits, with no wait before OpenRouter', async () => {
  vi.useFakeTimers()
  model.mockRejectedValueOnce(new ModelUnavailableError('503')).mockRejectedValueOnce(new ModelUnavailableError('503')).mockRejectedValueOnce(new ModelUnavailableError('503')).mockResolvedValueOnce(done)
  const result = run()
  await vi.advanceTimersByTimeAsync(2 * 30_000)
  await expect(result).resolves.toBe('done')
  expect(providers()).toEqual([undefined, undefined, undefined, 'openrouter'])
})

test('no 503 retry once the rate window is locked', async () => {
  live.lockedUntil = Date.now() + 60_000
  model.mockRejectedValue(new ModelUnavailableError('503'))
  await expect(run()).rejects.toBeInstanceOf(ModelUnavailableError)
  expect(model).toHaveBeenCalledTimes(1)
})

test('Stop during the 503 wait aborts without another call', async () => {
  vi.useFakeTimers()
  model.mockRejectedValue(new ModelUnavailableError('503'))
  const stop = new AbortController()
  const result = run(stop.signal)
  const settled = expect(result).rejects.toThrow('stopped')
  await vi.advanceTimersByTimeAsync(10_000)
  stop.abort(new Error('stopped'))
  await settled
  expect(model).toHaveBeenCalledTimes(1)
})

test('a window one short of full does not wait', async () => {
  live.used = fillWindow(USAGE_LIMIT - 1)
  model.mockResolvedValue(done)
  await expect(run()).resolves.toBe('done')
})

test('a full window waits until 2 slots are free, then calls', async () => {
  vi.useFakeTimers()
  live.used = fillWindow(USAGE_LIMIT)
  model.mockResolvedValue(done)
  const result = run()
  await vi.advanceTimersByTimeAsync(1000)
  // One slot free is not enough.
  expect(model).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1000)
  await expect(result).resolves.toBe('done')
  // Read before the call and again after the wait.
  expect(reads()).toBe(2)
})

test('an over-full window waits until 2 slots are free below the limit', async () => {
  vi.useFakeTimers()
  // 11 calls (another visitor's landed before the lock): 3 must expire, the third at 3s.
  live.used = fillWindow(USAGE_LIMIT + 1)
  model.mockResolvedValue(done)
  const result = run()
  await vi.advanceTimersByTimeAsync(2999)
  expect(model).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await expect(result).resolves.toBe('done')
})

test('waits again when other calls fill the window during the wait', async () => {
  vi.useFakeTimers()
  live.used = fillWindow(USAGE_LIMIT)
  model.mockResolvedValue(done)
  const result = run()
  await vi.advanceTimersByTimeAsync(1000)
  // Another visitor's calls arrive (expiring 3s to 12s): the window is still full when the first wait ends at 2s.
  live.used = fillWindow(USAGE_LIMIT).map(used => ({ ...used, expiresAt: used.expiresAt + 1000 }))
  await vi.advanceTimersByTimeAsync(1000)
  expect(model).not.toHaveBeenCalled()
  // The second wait ends when the new window's second call expires, at 4s.
  await vi.advanceTimersByTimeAsync(1999)
  expect(model).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await expect(result).resolves.toBe('done')
})

test('Stop during the wait aborts without calling', async () => {
  vi.useFakeTimers()
  live.used = fillWindow(USAGE_LIMIT)
  const stop = new AbortController()
  const result = run(stop.signal)
  const settled = expect(result).rejects.toThrow('stopped')
  await vi.advanceTimersByTimeAsync(500)
  stop.abort(new Error('stopped'))
  await settled
  expect(model).not.toHaveBeenCalled()
})

test('every call is logged with its provider, model, tool choice and reply or error', async () => {
  const finishCall = { id: '1', name: 'finish_and_reply', args: { reply: 'done' } }
  model
    .mockRejectedValueOnce(new ModelTimeoutError('t1'))
    .mockRejectedValueOnce(new ModelTimeoutError('t2'))
    .mockRejectedValueOnce(new ModelTimeoutError('t3'))
    .mockResolvedValueOnce({ ...turn(finishCall), model: 'free/model-x' })
  await run()
  expect(t.state().modelCalls.map(({ connection, model, toolChoice, error, toolCalls }) => ({ connection, model, toolChoice, error, toolCalls }))).toEqual([
    { connection: 'gemini', model: null, toolChoice: 'any', error: 't1', toolCalls: [] },
    { connection: 'gemini', model: null, toolChoice: 'any', error: 't2', toolCalls: [] },
    { connection: 'gemini', model: null, toolChoice: 'any', error: 't3', toolCalls: [] },
    { connection: 'openrouter', model: 'free/model-x', toolChoice: 'any', error: null, toolCalls: [finishCall] }
  ])
})

test('a stopped call is not logged', async () => {
  const stop = new AbortController()
  model.mockImplementation(async () => {
    stop.abort(new Error('stopped'))
    throw new Error('stopped')
  })
  await expect(run(stop.signal)).rejects.toThrow('stopped')
  expect(t.state().modelCalls).toEqual([])
})

test('sends the chat JWT with the call', async () => {
  model.mockResolvedValue(done)
  await run()
  expect(model).toHaveBeenCalledWith(expect.objectContaining({ toolChoice: 'any' }), 'token', expect.any(AbortSignal), expect.any(Function))
})

test('no chat JWT: no read, no call, and the data-access reply', async () => {
  live.token = null
  await expect(run()).resolves.toBe('Could not access data')
  expect(reads()).toBe(0)
  expect(model).not.toHaveBeenCalled()
})

test("Gemini's usage limit locks Send and fails the run", async () => {
  model.mockRejectedValue(new UsageLimitError('limit'))
  await expect(run()).rejects.toBeInstanceOf(UsageLimitError)
  expect(t.actions.some(({ type }) => type === lockSend.type)).toBe(true)
  expect(model).toHaveBeenCalledTimes(1)
})

test('a failed Supabase connection in a tool ends the run with the data-access reply', async () => {
  model.mockResolvedValueOnce(turn(call('get_all_skills')))
  vi.stubGlobal('fetch', vi.fn(async () => {
    throw new TypeError('fetch failed')
  }))
  try {
    await expect(run()).resolves.toBe('Could not access data')
    expect(model).toHaveBeenCalledTimes(1)
    expect(Object.values(t.state().run.toolCalls)).toEqual([{ ok: false, result: expect.any(String) }])
  } finally {
    vi.unstubAllGlobals()
  }
})

test('a run that fails for data access is reported undelivered as data_access', async () => {
  const { reportUndelivered } = await import('../telemetry')
  live.token = null
  await run()
  expect(vi.mocked(reportUndelivered)).toHaveBeenCalledWith('q', 'data_access', expect.any(DataAccessError))
})

test('a delivered run goes to Judy with the memory before it and the tool results', async () => {
  const { JUDY } = await import('../judy')
  model.mockResolvedValueOnce(finish('first')).mockResolvedValueOnce(turn(call('nope'))).mockResolvedValueOnce(finish('second'))
  const harness = createSiteHarness(t.store)
  await harness.run('one')
  await harness.run('two')
  expect(vi.mocked(JUDY.judge)).toHaveBeenLastCalledWith(
    {
      prompt: 'two',
      history: [
        { label: 'prompt', text: 'one' },
        { label: 'response', text: 'first' }
      ],
      toolResults: { 'nope({})': { ok: false, result: 'No tool named nope.' } },
      answer: 'second'
    },
    { signal: expect.any(AbortSignal) }
  )
})

test("Judy's own failure never reaches the visitor", async () => {
  const { JUDY } = await import('../judy')
  vi.mocked(JUDY.judge).mockRejectedValueOnce(new Error('judy down'))
  model.mockResolvedValueOnce(done)
  await expect(run()).resolves.toBe('done')
})

test('a busy OpenRouter model is retried 15 seconds after each failure', async () => {
  vi.useFakeTimers()
  live.useBackupLlm = true
  model.mockRejectedValueOnce(new ModelRateLimitedError('busy')).mockRejectedValueOnce(new ModelRateLimitedError('busy')).mockResolvedValueOnce(done)
  const result = run()
  await vi.advanceTimersByTimeAsync(14_999)
  expect(model).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(model).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(14_999)
  expect(model).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  await expect(result).resolves.toBe('done')
  expect(providers()).toEqual(['openrouter', 'openrouter', 'openrouter'])
})

test('a busy OpenRouter model gives up after its 2 retries; it never locks Send', async () => {
  vi.useFakeTimers()
  live.useBackupLlm = true
  model.mockRejectedValue(new ModelRateLimitedError('busy'))
  const result = expect(run()).rejects.toBeInstanceOf(ModelRateLimitedError)
  await vi.advanceTimersByTimeAsync(30_000)
  await result
  expect(model).toHaveBeenCalledTimes(3)
  expect(t.actions.some(a => a.type.includes('lockSend'))).toBe(false)
})
