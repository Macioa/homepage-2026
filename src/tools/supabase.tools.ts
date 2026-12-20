// Supabase tools: Postgres functions the chat role may run, called through PostgREST with the redux chat JWT.

import type { ToolContext } from 'imm_harness_ts'
import { callEdgeFunction, callRpc, DataAccessError } from '../connections/supabase'
import { SKILL_LABEL_REPLY, TOKEN_NOT_READY, TOOL } from '../prompts'
import { defineTool, type AppContext } from './tool'

// Tool args: plain types. Their schemas (and the arg descriptions the model sees, from the field docs) are
// generated into src/imm-harness.schemas.ts by imm-harness gen (the Vite plugin runs it).

export interface NoArgs {}

type Mode = 'precise' | 'start_to_end'

export interface SkillArgs {
  /** skill name, e.g. React */
  skill: string
  /** precise: actual days used; start_to_end: first to last use */
  mode?: Mode
}

export interface SkillsArgs {
  /** skill names, e.g. ["React","Go"] */
  skills: string[]
  /** precise: actual days used; start_to_end: first to last use */
  mode?: Mode
}

export interface SearchSkillsArgs {
  /**
   * skill name or partial name, e.g. react or postgre
   * @minLength 1
   */
  query: string
}

export interface PitchesArgs {
  /** pitch slugs */
  slugs: string[]
}

export interface PitchDetailArgs {
  /** pitch slugs */
  slugs: string[]
  /** precise: actual days used; start_to_end: first to last use */
  mode: Mode
}

export interface FaqArgs {
  /** FAQ slug */
  slug: string
}

export interface FaqsArgs {
  /** FAQ slugs */
  slugs: string[]
}

export interface SendMessageArgs {
  /**
   * the visitor's message to Ryan
   * @minLength 1
   * @maxLength 5000
   */
  message: string
  /**
   * the visitor's name or email, if given
   * @maxLength 320
   */
  from?: string
}

export interface GraphqlQueryArgs {
  /**
   * GraphQL query text, e.g. { skillsCollection(first:5) { edges { node { name } } } }
   * @minLength 1
   */
  query: string
}

type Ctx = ToolContext<AppContext>
// Anywhere in the text, so a leading # comment or a second operation can't hide it. The chat role has no
// mutation fields anyway; this keeps the refusal clear for the model.
const MUTATION = /\bmutation\b/i
const READ_ONLY = 'Read only: mutations are not allowed.'

async function rpc(fn: string, args: Record<string, unknown>, { signal, app: { token, onError } }: Ctx) {
  if (!token) throw new DataAccessError(TOKEN_NOT_READY)
  return callRpc(fn, args, token, onError, signal)
}

async function edgeFunction(fn: string, args: Record<string, unknown>, { signal, app: { token, onError } }: Ctx) {
  if (!token) throw new DataAccessError(TOKEN_NOT_READY)
  return callEdgeFunction(fn, args, token, onError, signal)
}

// Names of every Ryan skill (public.get_all_skills).
export const getAllSkills = defineTool('NoArgs', {
  name: 'get_all_skills',
  description: TOOL.getAllSkills,
  examplePrompt: "What are Ryan's top skills?",
  run: (_args, ctx) => rpc('get_all_skills', {}, ctx)
})

// One skill with when and how long Ryan used it (public.get_skill).
export const getSkill = defineTool('SkillArgs', {
  name: 'get_skill',
  description: TOOL.getSkill,
  examplePrompt: 'How long has Ryan worked with distributed systems?',
  run: ({ skill, mode }, ctx) => rpc('get_skill', { p_skill: skill, ...(mode && { p_mode: mode }) }, ctx)
})

// Several skills at once (public.get_skills).
export const getSkills = defineTool('SkillsArgs', {
  name: 'get_skills',
  description: TOOL.getSkills,
  run: ({ skills, mode }, ctx) => rpc('get_skills', { p_skills: skills, ...(mode && { p_mode: mode }) }, ctx)
})

const MAX_MATCHES = 5
const MIN_SCORE = 0.6

const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9+#]/g, '')

function editDistance(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = row
  }
  return prev[b.length]
}

// 1 = exact, 0.9 = one contains the other, else edit-distance similarity.
function similarity(query: string, name: string) {
  const q = normalize(query)
  const n = normalize(name)
  if (!q || !n) return 0
  if (q === n) return 1
  if (n.includes(q) || q.includes(n)) return 0.9
  return 1 - editDistance(q, n) / Math.max(q.length, n.length)
}

// get_all_skills rows may be names or { name } objects.
const skillName = (row: unknown) => (typeof row === 'string' ? row : (row as { name?: unknown })?.name)

// get_all_skills returns { msg, res: [...] }; a bare array is accepted too.
const skillRows = (all: unknown): unknown[] =>
  Array.isArray(all) ? all : Array.isArray((all as { res?: unknown })?.res) ? (all as { res: unknown[] }).res : []

export function matchSkills(query: string, names: string[]) {
  return names
    .map(name => ({ name, score: similarity(query, name) }))
    .filter(match => match.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_MATCHES)
    .map(match => match.name)
}

// Fuzzy name search over get_all_skills; the best match (else the query as typed) goes to public.search_skills
// through the embed-skill edge function, which labels it "PostgreSQL (3) + Other databases (..., total 9)".
export const searchSkills = defineTool('SearchSkillsArgs', {
  name: 'search_skills',
  description: TOOL.searchSkills,
  examplePrompt: 'How long has Ryan worked with distributed systems?',
  run: async ({ query }, ctx) => {
    const all = await rpc('get_all_skills', {}, ctx)
    const names = skillRows(all).map(skillName).filter((name): name is string => typeof name === 'string')
    const [best] = matchSkills(query, names)
    // embed-skill embeds the term, so an unlisted skill still gets its nearest groups (Azure -> cloud services).
    const rows = await edgeFunction('embed-skill', { query: [best ?? query], groupMode: 'precise' }, ctx)
    // Only the label reaches the model, with an instruction to keep the related-skills total.
    const labels = (Array.isArray(rows) ? rows : []).map(row => (row as { label?: unknown })?.label).filter(Boolean)
    return SKILL_LABEL_REPLY(labels.join('; '))
  }})

// Slug, type, title and when to use every pitch, no material (public.get_all_pitches).
export const getAllPitches = defineTool('NoArgs', {
  name: 'get_all_pitches',
  description: TOOL.getAllPitches,
  run: (_args, ctx) => rpc('get_all_pitches', {}, ctx)
})

// Material and keywords for named pitches, without skills or evidence (public.get_pitches).
export const getPitches = defineTool('PitchesArgs', {
  name: 'get_pitches',
  description: TOOL.getPitches,
  run: ({ slugs }, ctx) => rpc('get_pitches', { p_slugs: slugs }, ctx)
})

// Material, skills and evidence for named pitches (public.pitch_detail).
export const pitchDetail = defineTool('PitchDetailArgs', {
  name: 'pitch_detail',
  description: TOOL.pitchDetail,
  run: ({ slugs, mode }, ctx) => rpc('pitch_detail', { p_slugs: slugs, p_mode: mode }, ctx)
})

// Slug and question of every FAQ, no answers (public.get_all_faqs).
export const getAllFaqs = defineTool('NoArgs', {
  name: 'get_all_faqs',
  description: TOOL.getAllFaqs,
  run: (_args, ctx) => rpc('get_all_faqs', {}, ctx)
})

// One FAQ's question and answer; null for an unknown slug (public.get_faq).
export const getFaq = defineTool('FaqArgs', {
  name: 'get_faq',
  description: TOOL.getFaq,
  run: ({ slug }, ctx) => rpc('get_faq', { p_slug: slug }, ctx)
})

// Several FAQs at once; unknown slugs are dropped (public.get_faqs).
export const getFaqs = defineTool('FaqsArgs', {
  name: 'get_faqs',
  description: TOOL.getFaqs,
  run: ({ slugs }, ctx) => rpc('get_faqs', { p_slugs: slugs }, ctx)
})

// Leaves Ryan a message (public.send_message). Write-only: returns no row, so success is reported here.
export const sendMessage = defineTool('SendMessageArgs', {
  name: 'send_message',
  description: TOOL.sendMessage,
  examplePrompt: 'Leave Ryan a message.',
  run: async ({ message, from }, ctx) => {
    await rpc('send_message', { message, ...(from && { from }) }, ctx)
    return { sent: true }
  }})

type GraphqlResult = { data?: unknown; errors?: { message: string }[] }

// Any read query over the career tables through public.graphql_read, which runs pg_graphql in a read-only
// transaction: the database refuses every write. The schema is in the description. GraphQL errors (bad field)
// throw so the model can fix its query.
export const graphqlQuery = defineTool('GraphqlQueryArgs', {
  name: 'graphql_query',
  description: TOOL.graphqlQuery,
  run: async ({ query }, ctx) => {
    if (MUTATION.test(query)) throw new Error(READ_ONLY)
    const { data, errors } = (await rpc('graphql_read', { query }, ctx)) as GraphqlResult
    if (errors?.length) throw new Error(errors.map(e => e.message).join('; '))
    return data
  }})
