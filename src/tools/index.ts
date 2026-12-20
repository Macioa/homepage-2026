// Tool register: the data tools the model sees. The functional tools (finish_and_reply, no_appropriate_tool,
// off_topic_question, reset_context) are imm_harness_ts built-ins, set up in harness/index.ts.

import { createToolRegistry } from 'imm_harness_ts'
// Registers every args schema; the tools read theirs from it.
import '../imm-harness.schemas'
import { getAllFaqs, getAllPitches, getAllSkills, getFaq, getFaqs, getPitches, getSkill, getSkills, graphqlQuery, pitchDetail, searchSkills, sendMessage } from './supabase.tools'
import { testGetProjects, testGetSkills, testSearchJobs } from './test.tools'
import type { AppContext } from './tool'

export const TOOLS = createToolRegistry<AppContext>([
  getAllSkills,
  searchSkills,
  pitchDetail,
  sendMessage,
  graphqlQuery
  // NOT LIVE (search_skills covers them): getSkill, getSkills in supabase.tools.ts
  // NOT LIVE (graphql_query covers them): getAllPitches, getPitches, getAllFaqs, getFaq, getFaqs in supabase.tools.ts
  // TEST (not live): testGetSkills, testGetProjects, testSearchJobs in test.tools.ts
])

export { getAllFaqs, getAllPitches, getAllSkills, getFaq, getFaqs, getPitches, getSkill, getSkills, graphqlQuery, pitchDetail, searchSkills, sendMessage }
export { testGetProjects, testGetSkills, testSearchJobs }
export type { AppContext } from './tool'
