// TEST TOOLS: hardcoded responses, not real data.

import { TOOL } from '../prompts'
import { defineTool } from './tool'

const TEST_SKILLS = { skills: ['TypeScript', 'React', 'Redux', 'Node.js', 'Postgres'] }

const TEST_PROJECTS = {
  projects: [
    { name: 'TEST homepage-2026', stack: ['React', 'Redux', 'Gemini'] },
    { name: 'TEST dashboard', stack: ['TypeScript', 'WebSockets'] }
  ]
}

const TEST_JOBS = {
  jobs: [
    { role: 'TEST Senior Engineer', company: 'TEST Co.', years: '2022-2026' },
    { role: 'TEST Engineer', company: 'TEST Labs', years: '2018-2022' }
  ]
}

export interface TestNoArgs {}

export interface TestSearchArgs {
  /** keywords, e.g. react */
  query: string
}

export const testGetSkills = defineTool('TestNoArgs', {
  name: 'test_get_skills',
  description: TOOL.testGetSkills,
  run: async () => TEST_SKILLS})

export const testGetProjects = defineTool('TestNoArgs', {
  name: 'test_get_projects',
  description: TOOL.testGetProjects,
  run: async () => TEST_PROJECTS})

// The query is ignored.
export const testSearchJobs = defineTool('TestSearchArgs', {
  name: 'test_search_jobs',
  description: TOOL.testSearchJobs,
  run: async () => TEST_JOBS})
