// Plain functions with no access to the computer: text in, data out.
import type { Agent, ChangedFile, Context, Label, Meter, Note } from '../types'

const ORDER: Label[] = ['needs you', 'working', 'failed', 'replied', 'finished', 'stopped']
const ENDED: Label[] = ['finished', 'failed', 'stopped']
const MAX_ENDED = 5

/** Drops control and text-direction characters, so a name cannot disturb the terminal. */
export const clean = (value: unknown): string =>
  typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').trim()
    : ''

export const shorten = (text: string, width: number): string => {
  const chars = [...text]
  return chars.length <= width ? text : `${chars.slice(0, Math.max(1, width - 1)).join('')}…`
}

export function labelOf(status: unknown, state: unknown): Label {
  if (state === 'failed') return 'failed'
  if (state === 'stopped') return 'stopped'
  if (status === 'waiting' || state === 'blocked') return 'needs you'
  if (status === 'busy') return 'working'
  if (state === 'done') return 'finished'
  if (status === 'idle') return 'replied'
  return state === 'working' ? 'working' : 'finished'
}

/** The project folder. A Claude worktree counts as part of the project it came from. */
export const projectOf = (cwd: string): string => cwd.replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '') || '/'

export const folderOf = (cwd: string): string => clean(cwd.split(/[\\/]/).filter(Boolean).at(-1)) || '/'

/** Reads what `claude agents --json --all` prints. Throws when it is not a JSON array. */
export function parseAgents(json: string): Agent[] {
  const rows: unknown = JSON.parse(json)
  if (!Array.isArray(rows)) throw new Error('expected a list of sessions')
  const agents = rows.flatMap((row): Agent[] => {
    const id = clean(row?.sessionId) || clean(row?.id)
    if (!id) return []
    const cwd = typeof row.cwd === 'string' ? row.cwd : ''
    return [{
      id,
      name: clean(row.name) || id.slice(0, 8),
      cwd,
      project: projectOf(cwd),
      label: labelOf(row.status, row.state),
    }]
  })
  if (rows.length > 0 && agents.length === 0) throw new Error('no session could be read')
  agents.sort((a, b) => ORDER.indexOf(a.label) - ORDER.indexOf(b.label))
  let ended = 0
  return agents.filter(a => !ENDED.includes(a.label) || ++ended <= MAX_ENDED)
}

/** Groups sessions by project, the project that most needs attention first. */
export function groupByProject(agents: Agent[]): { project: string; agents: Agent[] }[] {
  const groups = new Map<string, Agent[]>()
  for (const agent of agents) groups.set(agent.project, [...(groups.get(agent.project) ?? []), agent])
  return [...groups].map(([project, list]) => ({ project, agents: list }))
}

export function summaryOf(agents: Agent[]): string {
  const count = (label: Label) => agents.filter(a => a.label === label).length
  const parts = [`${count('working')} working`]
  if (count('needs you') > 0) parts.push(`${count('needs you')} needs you`)
  return parts.join(' · ')
}

/** Sessions, other than this one, that started waiting since the last look. */
export function newlyWaiting(before: Agent[], after: Agent[], own: string): Agent[] {
  if (before.length === 0) return []
  const waiting = new Set(before.filter(a => a.label === 'needs you').map(a => a.id))
  return after.filter(a => a.label === 'needs you' && a.id !== own && !waiting.has(a.id))
}

/** Reads `git status --porcelain=v1 -z`. */
export function parseFiles(out: string): ChangedFile[] {
  const parts = out.split('\0')
  const files: ChangedFile[] = []
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? ''
    if (part.length < 4) continue
    const code = part.slice(0, 2)
    // A rename or copy is followed by the path it came from.
    if (/[RC]/.test(code)) i++
    const kind = code === '??' || code.includes('A') ? 'new'
      : code.includes('D') ? 'deleted'
      : code.includes('R') ? 'renamed'
      : 'edited'
    files.push({ kind, path: part.slice(3) })
  }
  return files
}

/** Adds the line counts `git diff --numstat -z` prints to the files they belong to. */
export function withLines(files: ChangedFile[], out: string): ChangedFile[] {
  const counts = new Map<string, { added: number; removed: number }>()
  const parts = out.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const match = /^(\d+)\t(\d+)\t([\s\S]*)$/.exec(parts[i] ?? '')
    const isRename = /^[\d-]+\t[\d-]+\t$/.test(parts[i] ?? '')
    // A rename leaves its path empty; the old and the new path follow.
    const path = isRename ? parts[i + 2] : match?.[3]
    if (isRename) i += 2
    if (match && path) counts.set(path, { added: Number(match[1]), removed: Number(match[2]) })
  }
  return files.map(file => ({ ...file, ...counts.get(file.path) }))
}

/** "in 2h 10m", or "" when the time is unknown or has passed. */
export function untilText(resetsAt: string | undefined, now: number): string {
  const minutes = Math.ceil((Date.parse(resetsAt ?? '') - now) / 60000)
  if (!(minutes > 0)) return ''
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days > 0) return `in ${days}d ${hours}h`
  return hours > 0 ? `in ${hours}h ${minutes % 60}m` : `in ${minutes}m`
}

const WINDOW_MS: Record<string, number> = { five_hour: 5 * 60 * 60 * 1000, seven_day: 7 * 24 * 60 * 60 * 1000 }

/** "may run out in 45m" when the pace so far would use up a limit before it resets, else "". */
export function runOutText(kind: string, percent: number, resetsAt: string | undefined, now: number): string {
  const total = WINDOW_MS[kind]
  const left = Date.parse(resetsAt ?? '') - now
  if (!total || !(left > 0)) return ''
  const elapsed = total - left
  // Too early, or too little used, for the pace to mean anything.
  if (elapsed < total / 10 || percent < 20 || percent >= 100) return ''
  const lasts = elapsed * (100 - percent) / percent
  return lasts < left ? `may run out ${untilText(new Date(now + lasts).toISOString(), now)}` : ''
}

type Usage = {
  rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[]
}

export function metersOf(usage: Usage, now: number): Meter[] {
  const names: Record<string, string> = { five_hour: '5-hour', seven_day: 'Weekly' }
  return usage.rateLimits.flatMap((limit): Meter[] => {
    const name = names[limit.kind]
    // A reading from before the last reset says nothing about now.
    if (!name || (limit.resetsAt && Date.parse(limit.resetsAt) <= now)) return []
    const warning = runOutText(limit.kind, limit.percentUsed, limit.resetsAt, now)
    return [{
      name, percent: Math.round(limit.percentUsed), note: untilText(limit.resetsAt, now), ...(warning ? { warning } : {}),
    }]
  })
}

export const contextMeter = (percent: number | undefined): Meter =>
  percent === undefined ? { name: 'Context', note: 'not known yet' } : { name: 'Context', percent, note: '' }

/** A stored context, checked as `noteOf` does. */
export function contextOf(value: unknown): Context | undefined {
  const context = value as Partial<Context> | null | undefined
  if (!Number.isFinite(context?.percent) || !Number.isFinite(context?.at)) return undefined
  return { percent: context!.percent!, at: context!.at! }
}

/** The row an arrow key moves to; undefined past either end. */
export function nextRow(ids: string[], from: string, selected: string, by: 1 | -1): string | undefined {
  const at = ids.includes(from) ? ids.indexOf(from) : ids.indexOf(selected)
  return at < 0 ? ids[0] : ids[at + by]
}

export function barOf(percent: number, width: number): { full: string; empty: string } {
  const full = Math.round((Math.min(100, Math.max(0, percent)) / 100) * width)
  return { full: '█'.repeat(full), empty: '░'.repeat(width - full) }
}

/** "updated 20m ago" once figures are ten minutes old, else "". */
export function ageText(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60000)
  if (minutes < 10) return ''
  return minutes < 60 ? `updated ${minutes}m ago` : `updated ${Math.floor(minutes / 60)}h ago`
}

const FILE_ACTIONS: Record<string, string> = {
  Edit: 'editing', MultiEdit: 'editing', Write: 'writing', NotebookEdit: 'editing', Read: 'reading',
}
const ACTIONS: Record<string, string> = {
  Bash: 'running a command', Grep: 'searching files', Glob: 'searching files', Agent: 'running a subagent',
  Task: 'running a subagent', WebFetch: 'reading the web', WebSearch: 'searching the web', Skill: 'using a skill',
  Yield: 'waiting for background work',
}
const QUIET = /^(Task(Create|Update|List|Get|Stop|Output)|TodoWrite|ToolSearch|AskUserQuestion|EnterPlanMode|ExitPlanMode)$/

/**
 * A few words for a tool call: the kind of action, and at most a file's name.
 * Commands, searches, addresses and file contents are never included.
 */
export function actionOf(tool: string, input: Record<string, unknown>): string | undefined {
  if (QUIET.test(tool)) return undefined
  const verb = FILE_ACTIONS[tool]
  if (verb) {
    const path = input.file_path ?? input.notebook_path
    return typeof path === 'string' ? `${verb} ${folderOf(path)}` : `${verb} a file`
  }
  if (tool.startsWith('mcp__')) return `using ${clean(tool.split('__')[1]) || 'a connector'}`
  return ACTIONS[tool] ?? `using ${clean(tool)}`
}

/** A stored note, checked, since another version may have written it. */
export function noteOf(value: unknown): Note | undefined {
  const note = value as Partial<Note> | undefined
  if (typeof note?.action !== 'string' || typeof note.at !== 'number') return undefined
  return { action: clean(note.action), at: note.at }
}

/** How long to rest git after a check: slow checks are kept under a tenth of the time. */
export const gitRestMs = (tookMs: number): number => (tookMs < 300 ? 0 : tookMs * 10)

/** How many open chats, the chosen one included, are in the folder its changed files come from. */
export const sharedBy = (agents: Agent[], chosen: Agent): number =>
  agents.filter(a => a.cwd === chosen.cwd && (a.id === chosen.id || !ENDED.includes(a.label))).length

/**
 * The "Refresh every" setting in milliseconds; anything unusable means 5 seconds.
 * The setting is text in plugin.json: as a number, a value saved by 1.0.0 stops the plugin from loading.
 */
export function refreshMsOf(setting: unknown): number {
  const seconds = typeof setting === 'number' || typeof setting === 'string' ? Number(setting) : NaN
  return (seconds >= 3 && seconds <= 60 ? Math.round(seconds) : 5) * 1000
}
