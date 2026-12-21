// runHarness memory: a run's prompt and final response are saved to harness.memory and sent, as human and ai turns
// between the system prompt and the new prompt, on the next run. A stopped run saves nothing.

import { beforeEach, expect, test, vi } from 'vitest'
import { callModel, type ModelRequest } from '../connections/gemini'
import { runHarness } from '.'
import { finish, testStore } from './test-helpers'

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

const live = () => new AbortController().signal
const sent = (call: number) => (model.mock.calls[call]![0] as ModelRequest).messages.map(({ type, data }) => [type, data.content])

test('the next run gets the last exchange between the system prompt and the new prompt', async () => {
  model.mockResolvedValueOnce(finish('Ryan knows React.')).mockResolvedValueOnce(finish('Since 2015.'))
  await runHarness({ prompt: 'top skill?', store: t.store, signal: live() })
  await runHarness({ prompt: 'how long?', store: t.store, signal: live() })
  expect(sent(1).slice(1)).toEqual([
    ['human', 'top skill?'],
    ['ai', 'Ryan knows React.'],
    ['human', 'how long?']
  ])
  expect(t.state().memory).toEqual([
    { prompt: 'top skill?', response: 'Ryan knows React.' },
    { prompt: 'how long?', response: 'Since 2015.' }
  ])
})

test('keeps the last 3 exchanges', async () => {
  for (const n of [1, 2, 3, 4]) {
    model.mockResolvedValueOnce(finish(`r${n}`))
    await runHarness({ prompt: `p${n}`, store: t.store, signal: live() })
  }
  expect(t.state().memory.map(({ prompt }) => prompt)).toEqual(['p2', 'p3', 'p4'])
})

test('a stopped run saves nothing', async () => {
  const stop = new AbortController()
  stop.abort(new Error('stopped'))
  model.mockResolvedValue(finish('unused'))
  await expect(runHarness({ prompt: 'q', store: t.store, signal: stop.signal })).rejects.toThrow()
  expect(t.state().memory).toEqual([])
})
