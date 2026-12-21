// imm_harness_ts's Store port over redux: its state lives in the `harness` slice; useBackup is read from
// ui.useBackupLlm, which the chat's backup button sets.

import type { HarnessState, Store } from 'imm_harness_ts'
import type { AppDispatch, RootState } from '../state'
import { replaceHarness } from '../state/harness'

export type SiteStore = { dispatch: AppDispatch; getState: () => RootState; subscribe: (listener: () => void) => () => void }

export function harnessStore({ dispatch, getState, subscribe }: SiteStore): Store<HarnessState> {
  const get = (): HarnessState => ({ ...getState().harness, useBackup: getState().ui.useBackupLlm })
  return {
    get,
    update: reducer => void dispatch(replaceHarness({ ...reducer(get()), useBackup: false })),
    subscribe
  }
}
