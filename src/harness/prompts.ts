// The site's prompts (src/prompts.ts) in imm_harness_ts's shape.

import { resolvePrompts, type Prompts } from 'imm_harness_ts'
import * as PROMPTS from '../prompts'

export const SITE_PROMPTS: Prompts = resolvePrompts({
  system: PROMPTS.SYSTEM,
  finalReply: PROMPTS.FINAL_REPLY,
  noToolCall: PROMPTS.NO_TOOL_CALL,
  noAppropriateTool: PROMPTS.NO_APPROPRIATE_TOOL,
  noUsableReply: PROMPTS.NO_USABLE_REPLY,
  offTopicReply: PROMPTS.OFF_TOPIC_REPLY,
  duplicateCall: PROMPTS.duplicateCall,
  unknownTool: PROMPTS.unknownTool,
  selectKeys: keys => PROMPTS.selectKeys([...keys]),
  reduce: PROMPTS.reduce,
  tools: {
    finish: PROMPTS.TOOL.finishAndReply,
    no_appropriate_tool: PROMPTS.TOOL.noAppropriateTool,
    off_topic: PROMPTS.TOOL.offTopicQuestion,
    reset_context: PROMPTS.TOOL.resetContext,
    select_keys: PROMPTS.TOOL.selectKeys
  },
  args: PROMPTS.TOOL_ARG
})
