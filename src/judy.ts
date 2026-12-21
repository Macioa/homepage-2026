// Judy, as a harness judge: every finished run goes to /api/judy (netlify/functions/judy.mts) to be graded, in the
// background, so the reply never waits. The function reports a failing verdict to Sentry; here a failed or skipped
// grading is ignored.

import { defineJudge, httpJudge, type HarnessState } from 'imm_harness_ts'

export type JudyCase = { prompt: string; history: unknown; toolResults: unknown; answer: string }

// Judy reads chat memory as labeled turns.
export const labeledMemory = ({ memory }: HarnessState) =>
  memory.flatMap(({ prompt, response }) => [
    { label: 'prompt', text: prompt },
    { label: 'response', text: response }
  ])

export const JUDY = defineJudge<JudyCase, unknown>({
  name: 'judy',
  toCase: ({ prompt, reply, state }) => ({ prompt, history: labeledMemory(state), toolResults: state.run.toolCalls, answer: reply }),
  judge: httpJudge<JudyCase>({ url: '/api/judy' }),
  // Soft fail: Judy never errors at the caller.
  onError: () => {}
})
