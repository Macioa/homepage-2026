// The tool loop as this site sets it up: after 9 tool calls the loop ends and the final reply is written in one more
// call (toolChoice 'none'); a turn that reaches the limit runs all its calls; finish_and_reply and
// off_topic_question still end the loop as before. An unusable final reply is asked for once more.

import { beforeEach, expect, test, vi } from 'vitest'
import { callModel, type ModelRequest, type ToolCall } from '../connections/gemini'
import { createSiteHarness } from '.'
import { call, finalText, testStore, turn } from './test-helpers'

vi.mock('../connections/gemini', async importOriginal => ({ ...(await importOriginal<object>()), callModel: vi.fn() }))
vi.mock('../state/usage', async importOriginal => ({ ...(await importOriginal<object>()), fetchGeminiUsage: vi.fn(() => () => ({ unwrap: async () => {} })) }))
vi.mock('../judy', async importOriginal => {
  const judy = await importOriginal<typeof import('../judy')>()
  return { ...judy, JUDY: { ...judy.JUDY, judge: vi.fn() } }
})
vi.mock('../telemetry', () => ({ reportUndelivered: vi.fn() }))

const model = vi.mocked(callModel)
let t: ReturnType<typeof testStore>

beforeEach(() => {
  model.mockReset()
  t = testStore({ token: 'token', useBackupLlm: false, used: [], lockedUntil: 0 })
})

const run = (overrides = {}) => createSiteHarness(t.store, overrides).run('q', { signal: new AbortController().signal })

let ids = 0
// test_search_jobs is not live, so each call fails as an unknown tool: it still counts and is still saved.
const search = (query: string): ToolCall => call('test_search_jobs', { query })

// A broken limit would loop forever on microtasks, past the test timeout; fail fast instead.
const MAX_MODEL_CALLS = 30
function guard() {
  if (model.mock.calls.length > MAX_MODEL_CALLS) throw new Error('runaway loop: tool limit not applied')
}

// Each loop turn makes `perTurn` data calls; the final-reply call (toolChoice 'none') answers 'final'.
function modelMaking(perTurn: number) {
  model.mockImplementation(async ({ toolChoice }: ModelRequest) => {
    guard()
    return toolChoice === 'none' ? finalText('final') : turn(...Array.from({ length: perTurn }, (_, i) => search(`q${ids++}-${i}`)))
  })
}

// Loop turns only: select_keys (reset_context's reload) is forced with 'any' too.
const loopTurns = () => model.mock.calls.filter(([{ toolChoice, tools }]) => toolChoice === 'any' && tools?.[0]?.function.name !== 'select_keys').length
const lastChoice = () => model.mock.calls.at(-1)?.[0].toolChoice

test('ends after 9 tool calls and writes the final reply', async () => {
  modelMaking(1)
  await expect(run()).resolves.toBe('final')
  expect(loopTurns()).toBe(9)
  expect(lastChoice()).toBe('none')
})

test('counts every call in a turn', async () => {
  modelMaking(3)
  await expect(run()).resolves.toBe('final')
  expect(loopTurns()).toBe(3)
})

test('the turn that reaches the limit runs all its calls', async () => {
  modelMaking(12)
  await expect(run()).resolves.toBe('final')
  expect(loopTurns()).toBe(1)
  expect(Object.keys(t.state().run.toolCalls)).toHaveLength(12)
})

test('below the limit the loop continues', async () => {
  model
    .mockResolvedValueOnce(turn(search('a'), search('b'), search('c'), search('d')))
    .mockResolvedValueOnce(turn(search('e'), search('f'), search('g'), search('h')))
    .mockResolvedValueOnce(turn(call('finish_and_reply', { reply: 'done' })))
  await expect(run()).resolves.toBe('done')
  expect(loopTurns()).toBe(3)
})

test('finish_and_reply at the limit keeps its reply', async () => {
  model.mockResolvedValueOnce(turn(...'abcdefgh'.split('').map(search))).mockResolvedValueOnce(turn(call('finish_and_reply', { reply: 'done' })))
  await expect(run()).resolves.toBe('done')
  expect(model).toHaveBeenCalledTimes(2)
})

test('off_topic_question at the limit keeps its fixed reply', async () => {
  model.mockResolvedValueOnce(turn(...'abcdefgh'.split('').map(search))).mockResolvedValueOnce(turn(call('off_topic_question')))
  await expect(run()).resolves.toBe("That's not what i'm here for")
  expect(model).toHaveBeenCalledTimes(2)
})

const MARKUP = '<dots_function_call>\n<invoke name="graphql_query">'

test('a finish_and_reply with tool markup gets a final reply written instead', async () => {
  model.mockResolvedValueOnce(turn(call('finish_and_reply', { reply: MARKUP }))).mockResolvedValueOnce(finalText('clean'))
  await expect(run()).resolves.toBe('clean')
  expect(lastChoice()).toBe('none')
})

test('an unusable final reply is asked for once more', async () => {
  model.mockResolvedValueOnce(turn(call('finish_and_reply', { reply: ' ' }))).mockResolvedValueOnce(finalText(MARKUP)).mockResolvedValueOnce(finalText('clean'))
  await expect(run()).resolves.toBe('clean')
  expect(model).toHaveBeenCalledTimes(3)
})

test('a second unusable final reply fails with a plain message, never the markup', async () => {
  model.mockResolvedValueOnce(turn(call('finish_and_reply', { reply: MARKUP }))).mockResolvedValue(finalText(MARKUP))
  await expect(run()).rejects.toThrow("Couldn't get an answer. Try again.")
  expect(model).toHaveBeenCalledTimes(3)
})

test('the model sees the functional tools first, then the live data tools', async () => {
  model.mockResolvedValueOnce(turn(call('finish_and_reply', { reply: 'done' })))
  await run()
  expect(model.mock.calls[0]?.[0].tools?.map(({ function: { name } }) => name)).toEqual([
    'finish_and_reply',
    'no_appropriate_tool',
    'off_topic_question',
    'get_all_skills',
    'search_skills',
    'pitch_detail',
    'send_message',
    'graphql_query'
  ])
})

test('the count carries across reset_context (when it is offered)', async () => {
  model.mockImplementation(async ({ toolChoice, tools }: ModelRequest) => {
    guard()
    if (toolChoice === 'none') return finalText('final')
    if (tools?.[0]?.function.name === 'select_keys') return turn(call('select_keys', { keys: [] }))
    return loopTurns() === 1 ? turn(...'abcdefg'.split('').map(search), call('reset_context')) : turn(search(`x${ids++}`))
  })
  await expect(run({ builtins: { reset_context: true } })).resolves.toBe('final')
  // 8 calls in the first turn, 1 more after the reset reaches 9.
  expect(loopTurns()).toBe(2)
})
