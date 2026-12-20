// Harness state: imm_harness_ts's HarnessState (the run's prompt and tool results, chat memory, model call log)
// kept in redux. The harness changes it through its own pure reducers; this slice only stores the result
// (harness/store.ts). The backup choice lives in ui.useBackupLlm, not here.

import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import { INITIAL_STATE, type HarnessState } from 'imm_harness_ts'

const harness = createSlice({
  name: 'harness',
  initialState: INITIAL_STATE,
  reducers: {
    replaceHarness: (_, { payload }: PayloadAction<HarnessState>) => payload
  }
})

export const { replaceHarness } = harness.actions
export const harnessReducer = harness.reducer
