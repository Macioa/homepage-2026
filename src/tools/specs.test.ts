// The tool specs the model gets: every tool, live or not, has a schema, and none uses `const` or an anyOf of
// literals, which Gemini rejects (it takes enum).

import { expect, test } from 'vitest'
import { TOOLS } from '.'
import * as supabase from './supabase.tools'
import * as testing from './test.tools'

const all = [...Object.values(supabase), ...Object.values(testing)].filter(value => typeof value === 'object' && value !== null && 'run' in value)

test('every tool has a provider-safe schema', () => {
  expect(all.length).toBe(15)
  for (const tool of all as { name: string; args: { jsonSchema: unknown } }[]) {
    expect(JSON.stringify(tool.args.jsonSchema), tool.name).not.toMatch(/"const"|"anyOf"/)
  }
})

test('mode is an enum with its description', () => {
  const [pitchDetail] = TOOLS.specs().filter(({ function: { name } }) => name === 'pitch_detail')
  expect(pitchDetail?.function.parameters).toMatchObject({
    required: ['slugs', 'mode'],
    properties: { mode: { type: 'string', enum: ['precise', 'start_to_end'], description: 'precise: actual days used; start_to_end: first to last use' } }
  })
})
