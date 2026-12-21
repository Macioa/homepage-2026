// What every data tool gets as ctx.app: the Supabase chat JWT (null until fetched) and the onError that records a
// failed request (state/networkErrors.ts). The harness supplies it per call (harness/index.ts).

import { toolkit } from 'imm_harness_ts'
import type { OnNetworkError } from '../connections/networkError'

export type AppContext = { token: string | null; onError: OnNetworkError }

export const { defineTool } = toolkit<AppContext>()
