import { expect, mock, test } from 'claude-code/testing'

import { actionOf, ageText, barOf, clean, contextMeter, contextOf, folderOf, gitRestMs, labelOf, metersOf, newlyWaiting, nextRow, noteOf, parseAgents, parseFiles, projectOf, refreshMsOf, runOutText, sharedBy, shorten, summaryOf, untilText, withLines } from '../hooks/logic'

const PANE = {
  plugin: 'sideglance',
  component: 'Pane',
  requestId: 'sideglance',
  surface: 'terminal',
  props: {
    title: 'Agents', isFocused: false, bodyColumns: 44, placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 }, view: {},
  },
} as const

/** One refresh at the default speed. */
const EVERY = 5000

const SESSIONS = JSON.stringify([
  { sessionId: 'a', name: 'Review backend', cwd: '/w/api', status: 'idle' },
  { sessionId: 'b', name: 'Fix login', cwd: '/w/web', status: 'busy', state: 'working' },
])

test('labels follow status and state', () => {
  expect(labelOf('busy', 'working')).toBe('working')
  expect(labelOf('waiting', undefined)).toBe('needs you')
  expect(labelOf('idle', 'blocked')).toBe('needs you')
  expect(labelOf('idle', undefined)).toBe('replied')
  expect(labelOf(undefined, 'done')).toBe('finished')
  expect(labelOf(undefined, 'failed')).toBe('failed')
  expect(labelOf('idle', 'stopped')).toBe('stopped')
  expect(labelOf('idle', 'done')).toBe('finished')
  expect(labelOf(undefined, 'working')).toBe('working')
  expect(labelOf('something new', undefined)).toBe('finished')
})

test('old finished sessions are capped and control characters removed', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ sessionId: `${i}`, name: 'x\u001b', cwd: '/', state: 'done' }))
  const agents = parseAgents(JSON.stringify(many))
  expect(agents.length).toBe(5)
  expect(agents[0]?.name).toBe('x')
})

test('git output: edits, new files, spaces, renames', () => {
  expect(parseFiles(' M a.ts\0?? my file.ts\0R  new.ts\0old.ts\0 D gone.ts\0')).toEqual([
    { kind: 'edited', path: 'a.ts' },
    { kind: 'new', path: 'my file.ts' },
    { kind: 'renamed', path: 'new.ts' },
    { kind: 'deleted', path: 'gone.ts' },
  ])
})

test('line counts join their files, renames and binaries included', () => {
  const files = parseFiles(' M a.ts\0R  new.ts\0old.ts\0 M pic.png\0')
  expect(withLines(files, '3\t1\ta.ts\x005\t0\t\0old.ts\0new.ts\0-\t-\tpic.png\0')).toEqual([
    { kind: 'edited', path: 'a.ts', added: 3, removed: 1 },
    { kind: 'renamed', path: 'new.ts', added: 5, removed: 0 },
    { kind: 'edited', path: 'pic.png' },
  ])
})

test('usage: reset times, stale readings dropped, bars stay in range', () => {
  const now = Date.parse('2026-01-01T00:00:00Z')
  expect(untilText('2026-01-01T02:10:00Z', now)).toBe('in 2h 10m')
  expect(untilText('2026-01-03T05:00:00Z', now)).toBe('in 2d 5h')
  expect(untilText(undefined, now)).toBe('')
  const usage = {
    rateLimits: [
      { kind: 'five_hour', percentUsed: 62.4, resetsAt: '2026-01-01T00:30:00Z' },
      { kind: 'seven_day', percentUsed: 99, resetsAt: '2025-12-31T00:00:00Z' },
    ],
  }
  expect(metersOf(usage, now)).toEqual([
    { name: '5-hour', percent: 62, note: 'in 30m' },
  ])
  expect(barOf(150, 10)).toEqual({ full: '██████████', empty: '' })
})

test('a worktree belongs to its project, and names cannot carry terminal codes', () => {
  expect(projectOf('/w/app/.claude/worktrees/fix-1')).toBe('/w/app')
  expect(projectOf('C:\\w\\app\\.claude\\worktrees\\x')).toBe('C:\\w\\app')
  expect(folderOf('C:\\w\\app')).toBe('app')
  expect(clean('a\u001b[31m\u202eb')).toBe('a [31m b')
})

test('only another session that newly waits raises an alert', () => {
  const agent = (id: string, label: 'needs you' | 'working') => ({ id, name: id, cwd: '/', project: '/', label })
  const before = [agent('own', 'working'), agent('b', 'working'), agent('c', 'needs you')]
  const after = [agent('own', 'needs you'), agent('b', 'needs you'), agent('c', 'needs you')]
  expect(newlyWaiting(before, after, 'own').map(a => a.id)).toEqual(['b'])
  expect(newlyWaiting([], after, 'own')).toEqual([])
})

test('actions name a file at most, never a command, search or address', () => {
  expect(actionOf('Edit', { file_path: '/w/src/login.ts' })).toBe('editing login.ts')
  expect(actionOf('Bash', { command: 'export KEY=secret' })).toBe('running a command')
  expect(actionOf('WebFetch', { url: 'https://secret' })).toBe('reading the web')
  expect(actionOf('mcp__drive__search', { q: 'secret' })).toBe('using drive')
  expect(actionOf('TaskUpdate', {})).toBeUndefined()
  expect(actionOf('Yield', {})).toBe('waiting for background work')
})

test('slow git rests, old usage says so, unknown session lists are refused', () => {
  expect(gitRestMs(50)).toBe(0)
  expect(gitRestMs(2000)).toBe(20000)
  expect(ageText(0, 5 * 60000)).toBe('')
  expect(ageText(0, 20 * 60000)).toBe('updated 20m ago')
  let message = ''
  try { parseAgents('[{"other":1}]') } catch (error) { message = String(error) }
  expect(message).toContain('no session could be read')
})

test('a tool call passes through unchanged and its note is shared, then removed', async ($, on) => {
  const clock = mock.clock(on, { now: 5000 })
  const stored = new Map<string, unknown>()
  on('store.set', (_, e) => { stored.set(e.key, e.value); return { value: { isSet: true, version: 1 } } })
  on('store.delete', (_, e) => { stored.delete(e.key); return { value: { isDeleted: true, version: 1 } } })
  on('session.id', () => ({ value: 'own' }))
  const seen: unknown[] = []
  on('tool.call', (_, e) => { seen.push(e.tool === 'Bash' && e.command); return { result: {}, text: 'ok' } })
  on('turn.complete', () => ({ text: 'done' }))

  await $.tool.call({ tool: 'Bash', command: 'echo private' })
  await clock.advance(0)
  expect(seen).toEqual(['echo private'])
  expect(stored.get('note:own')).toEqual({ action: 'running a command', at: 5000 })

  await $.turn.complete({ reason: 'answer', text: 'done' } as never)
  await clock.advance(0)
  expect(stored.has('note:own')).toBe(false)
})

test('panel lists sessions, switches files on click, and rests when hidden', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { 'note:b': { action: 'editing login.ts', step: 'step 2 of 3 · Test', at: 0 } })
  let isShown = true
  let listed = 0
  let sessions = SESSIONS
  on('command.register', () => ({ value: { command: 'sideglance' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'sideglance', title: 'Agents', isShown, isFocused: false, isPlaced: true }] }))
  on('session.id', () => ({ value: 'a' }))
  const toasts: string[] = []
  on('ui.toast', (_, e) => { toasts.push(e.text ?? ''); return { value: undefined } })
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000, percent: 41 }, rateLimits: [{ kind: 'five_hour', percentUsed: 62 }] },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', (_, e) => {
    const ok = (stdout: string) => ({
      value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    })
    if (e.argv[0] === 'claude') { listed++; return ok(sessions) }
    if (e.argv.includes('diff')) return ok('4\t2\tlogin.ts\0')
    return ok(e.init?.cwd === '/w/web' ? ' M login.ts\0' : '')
  })

  await $.session.start({ cwd: '/w/api', surface: 'terminal', isInteractive: true })
  await clock.advance(EVERY - 1000)
  expect(listed).toBe(1)
  await clock.advance(1000)
  expect(listed).toBe(2)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^1 working$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^USAGE · whole account$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^FILES CHANGED · api$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^No changes since last commit$/ })).toBeDefined()

  expect(await ui.find({ type: 'Text', text: /editing login\.ts/ })).toBeDefined()
  // Stored by an earlier build that also shared steps.
  expect(await ui.find({ type: 'Text', text: /step 2 of 3/ })).toBeUndefined()

  expect(await ui.find({ type: 'Text', text: /this chat · replied/ })).toBeDefined()

  expect(await ui.find({ type: 'Text', text: /Context.*41%/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^› .* · this chat$/ })).toBeDefined()

  await ui.press({ key: 'b' })
  expect(await ui.find({ type: 'Text', text: /Context.*not known yet/ })).toBeDefined()
  // The label stays on this terminal's chat when another one is selected.
  expect(await ui.find({ type: 'Text', text: /this chat · replied/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /this chat · working/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /login\.ts/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\+4/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^FILES CHANGED · web$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^1 file since last commit$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /5-hour.*62%/ })).toBeDefined()

  sessions = SESSIONS.replace('"busy"', '"waiting"')
  await clock.advance(EVERY)
  expect(toasts).toEqual(['Fix login needs you'])

  isShown = false
  const before = listed
  await clock.advance(9000)
  expect(listed).toBe(before)
  await ui.unmount()
})

test('arrows step through rows, stop at the ends, and recover from a lost row', () => {
  const ids = ['a', 'b', 'c']
  expect(nextRow(ids, 'a', 'a', 1)).toBe('b')
  expect(nextRow(ids, 'b', 'a', -1)).toBe('a')
  expect(nextRow(ids, 'c', 'a', 1)).toBeUndefined()
  expect(nextRow(ids, 'a', 'a', -1)).toBeUndefined()
  // Nothing highlighted, or its session has gone: carry on from the selected one.
  expect(nextRow(ids, '', 'b', 1)).toBe('c')
  expect(nextRow(ids, 'gone', 'b', -1)).toBe('a')
  expect(nextRow(ids, 'gone', 'gone', 1)).toBe('a')
  expect(nextRow([], '', '', 1)).toBeUndefined()
})

test('a stored context is checked, and an unknown one is never a number', () => {
  expect(contextOf({ percent: 35, at: 1 })).toEqual({ percent: 35, at: 1 })
  expect(contextOf({ percent: 0, at: 1 })).toEqual({ percent: 0, at: 1 })
  for (const bad of [undefined, null, 'x', {}, { percent: '35', at: 1 }, { percent: NaN, at: 1 }, { percent: 5 }]) {
    expect(contextOf(bad)).toBeUndefined()
  }
  expect(contextMeter(0)).toEqual({ name: 'Context', percent: 0, note: '' })
  expect(contextMeter(undefined)).toEqual({ name: 'Context', note: 'not known yet' })
})

/** A terminal with two sessions, `a` being its own, and storage that can be looked into. */
function terminal(on: any, stored = new Map<string, unknown>(), sessions = () => SESSIONS) {
  const state = { opened: [] as string[], commands: [] as string[], claudeExit: 0, gitExit: 0, diffExit: 0, gitError: '', diff: '', runs: [] as any[], hold: undefined as Promise<void> | undefined, isStoreBusy: false, usageFails: false, files: '', sounds: [] as any[], play: () => {}, toasts: [] as string[], limits: [] as any[], own: 'a', percent: 41 as number | undefined, isShown: true, listed: 0, git: 0, writes: 0, stored }
  const checkStore = () => { if (state.isStoreBusy) throw new Error('store is locked') }
  on('store.get', (_: any, e: any) => checkStore() ?? ({
    value: stored.get(e.key), ...(e.isVersioned ? { version: stored.has(e.key) ? 1 : 0 } : {}),
  }))
  on('store.keys', () => ({ value: [...stored.keys()] }))
  on('store.set', (_: any, e: any) => { checkStore(); state.writes++; stored.set(e.key, e.value); return { value: { isSet: true, version: 1 } } })
  on('store.delete', (_: any, e: any) => { stored.delete(e.key); return { value: { isDeleted: true, version: 1 } } })
  on('command.register', (_: any, e: any) => { state.commands.push(e.name); return { value: { command: e.name } } })
  on('ui.open', (_: any, e: any) => { state.opened.push(e.id); return { value: { isPlaced: true } } })
  on('ui.panes', () => ({ value: [{ id: 'sideglance', title: 'Agents', isShown: state.isShown, isFocused: true, isPlaced: true }] }))
  on('ui.toast', (_: any, e: any) => { state.toasts.push(e.text); return { value: undefined } })
  on('audio.play', (_: any, e: any) => { state.sounds.push(e); state.play(); return { value: undefined } })
  on('session.id', () => ({ value: state.own }))
  on('session.usage', () => state.usageFails ? { value: undefined as any } : ({ value: { startedAt: 0, context: { window: 200000, percent: state.percent }, rateLimits: state.limits } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.end', (_: any, e: any) => ({ sessionId: e.sessionId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('process.run', async (_: any, e: any) => {
    state.runs.push(e)
    if (e.argv[0] === 'claude') state.listed++
    else state.git++
    const isClaude = e.argv[0] === 'claude'
    const isStatus = e.argv.includes('status')
    if (isStatus) await state.hold
    const stdout = isClaude ? sessions() : isStatus ? state.files : state.diff
    const exitCode = isClaude ? state.claudeExit : isStatus ? state.gitExit : state.diffExit
    return { value: { exitCode, stdout, stderr: isClaude ? '' : state.gitError, isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return state
}
const START = { cwd: '/w/api', surface: 'terminal', isInteractive: true } as const

test('context follows the selected session and is saved only when it changes', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const state = terminal(on, new Map<string, unknown>([['context:b', { percent: 35, at: 1000 }]]))
  await $.session.start(START)
  await clock.advance(EVERY)
  const ui = await $.ui.mount(PANE)
  expect((state.stored.get('context:a') as any)?.percent).toBe(41)
  const writes = state.writes
  await clock.advance(30000)
  expect(state.writes).toBe(writes)

  await ui.press({ key: 'b' })
  expect(await ui.find({ type: 'Text', text: /Context.*35%/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^› Fix login$/ })).toBeDefined()
  await ui.press({ key: 'a' })
  expect(await ui.find({ type: 'Text', text: /Context.*41%/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^› .* · this chat$/ })).toBeDefined()

  // Compacted: no figure until the next reply, so the old one must not linger.
  state.percent = undefined
  await clock.advance(EVERY)
  expect(state.stored.has('context:a')).toBe(false)
  await ui.unmount()
})

test('a reply saves the context even while the panel is hidden, and a subagent does not', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const state = terminal(on)
  state.isShown = false
  await $.turn.complete({ reason: 'answer', text: 'done', agentId: 'sub' } as never)
  await clock.advance(0)
  expect(state.stored.has('context:a')).toBe(false)
  await $.turn.complete({ reason: 'answer', text: 'done' } as never)
  await clock.advance(0)
  expect((state.stored.get('context:a') as any)?.percent).toBe(41)
  expect(state.listed).toBe(0)
})

test('when the terminal holds another chat, the label, files and context go with it', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const state = terminal(on, new Map<string, unknown>([['context:b', { percent: 35, at: 1000 }]]))
  await $.session.start(START)
  await clock.advance(EVERY)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /this chat · replied/ })).toBeDefined()

  // Just resumed: no figure of its own until a reply, so the stored one is shown and kept.
  state.own = 'b'
  state.percent = undefined
  await clock.advance(EVERY)
  expect(await ui.find({ type: 'Text', text: /this chat · working/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /this chat · replied/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^FILES CHANGED · web$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Context.*35%/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^› .* · this chat$/ })).toBeDefined()
  expect(state.stored.has('context:b')).toBe(true)
  await ui.unmount()
})

test('a session that ends cleans up, and week-old leftovers go', async ($, on) => {
  const day = 24 * 60 * 60 * 1000
  const clock = mock.clock(on, { now: 10 * day })
  const state = terminal(on, new Map<string, unknown>([
    ['context:old', { percent: 5, at: 2 * day }], ['context:recent', { percent: 5, at: 8 * day }],
    ['note:old', { action: 'x', at: 8 * day }], ['alert:old', 8 * day], ['context:broken', 'x'],
  ]))
  await $.session.start(START)
  await clock.advance(0)
  expect([...state.stored.keys()].filter(k => !k.endsWith(':a'))).toEqual(['context:recent'])
  // Reloading plugins ends the session for the plugin alone; the chat is still open.
  await ($ as any).session.end({ reason: 'unload', sessionId: 'a' })
  await clock.advance(0)
  expect(state.stored.has('context:a')).toBe(true)
  await ($ as any).session.end({ reason: 'prompt_input_exit', sessionId: 'a' })
  await clock.advance(0)
  expect(state.stored.has('context:a')).toBe(false)
})

test('a long name keeps its place in a narrow panel, and no session means no section', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  let sessions = JSON.stringify([{ sessionId: 'a', name: 'n'.repeat(80), cwd: '/w/api', status: 'idle' }])
  terminal(on, new Map(), () => sessions)
  await $.session.start(START)
  await clock.advance(EVERY)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 30 } })
  const heading = await ui.find({ type: 'Text', text: /^› n+… · this chat$/ })
  expect([...(heading?.text ?? '')].length).toBe(30)

  sessions = '[]'
  await clock.advance(EVERY)
  expect(await ui.find({ type: 'Text', text: /^›/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /FILES CHANGED/ })).toBeUndefined()
  await ui.unmount()
})

const NOW = Date.parse('2026-01-01T00:00:00Z')
const HOUR = 60 * 60 * 1000
const resetIn = (hours: number) => new Date(NOW + hours * HOUR).toISOString()

test('warns when the pace so far would use up a limit before it resets', () => {
  // Half of it in the first hour: the other half lasts one more hour, and the reset is four away.
  expect(runOutText('five_hour', 50, resetIn(4), NOW)).toBe('may run out in 1h 0m')
  expect(runOutText('five_hour', 90, resetIn(1), NOW)).toBe('may run out in 27m')
  // Two days in, 60% gone, five days to go.
  expect(runOutText('seven_day', 60, resetIn(5 * 24), NOW)).toBe('may run out in 1d 8h')
})

test('says nothing when the limit would last until it resets', () => {
  expect(runOutText('five_hour', 40, resetIn(2.5), NOW)).toBe('')
  expect(runOutText('five_hour', 50, resetIn(2.5), NOW)).toBe('')
})

test('says nothing while a guess would be unreliable', () => {
  // The first tenth of the window, or little used so far.
  expect(runOutText('five_hour', 40, resetIn(4.75), NOW)).toBe('')
  expect(runOutText('five_hour', 19, resetIn(4.4), NOW)).toBe('')
})

test('says nothing for a limit that is used up, unknown or has an odd reset time', () => {
  expect(runOutText('five_hour', 100, resetIn(4), NOW)).toBe('')
  expect(runOutText('monthly', 50, resetIn(4), NOW)).toBe('')
  expect(runOutText('five_hour', 50, undefined, NOW)).toBe('')
  expect(runOutText('five_hour', 50, 'soon', NOW)).toBe('')
  expect(runOutText('five_hour', 50, resetIn(-1), NOW)).toBe('')
  expect(runOutText('five_hour', 50, resetIn(9), NOW)).toBe('')
})

test('the panel shows the warning under its own limit only', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  state.limits = [
    { kind: 'five_hour', percentUsed: 50, resetsAt: resetIn(4) },
    { kind: 'seven_day', percentUsed: 10, resetsAt: resetIn(5 * 24) },
  ]
  await $.session.start(START)
  await clock.advance(0)
  const ui = await $.ui.mount(PANE)
  expect((await ui.findAll({ type: 'Text', text: /^ *may run out in/ })).length).toBe(1)
  state.limits = [{ kind: 'five_hour', percentUsed: 2, resetsAt: resetIn(5) }]
  await clock.advance(EVERY)
  expect(await ui.find({ type: 'Text', text: /may run out/ })).toBeUndefined()
  await ui.unmount()
})

const waiting = (...ids: string[]) => JSON.stringify(['a', 'b', 'c'].map(id => (
  { sessionId: id, name: id, cwd: '/w', status: ids.includes(id) ? 'waiting' : 'busy' }
)))

test('one sound plays when chats start waiting, and none while they go on waiting', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  let sessions = waiting()
  const state = terminal(on, new Map(), () => sessions)
  await $.session.start(START)
  await clock.advance(EVERY)
  expect(state.sounds.length).toBe(0)
  sessions = waiting('b', 'c')
  await clock.advance(EVERY)
  expect(state.toasts.length).toBe(2)
  expect(state.sounds.length).toBe(1)
  await clock.advance(60000)
  expect(state.sounds.length).toBe(1)
})

test('this chat waiting plays the sound too, without a message about itself', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  let sessions = waiting()
  const state = terminal(on, new Map(), () => sessions)
  await $.session.start(START)
  await clock.advance(EVERY)
  sessions = waiting('a')
  await clock.advance(EVERY)
  expect(state.sounds.length).toBe(1)
  expect(state.toasts).toEqual([])
})

test('a sound another terminal has just played is not played again', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  let sessions = waiting()
  const state = terminal(on, new Map<string, unknown>([['alert:sound', NOW + 2000]]), () => sessions)
  await $.session.start(START)
  await clock.advance(EVERY)
  sessions = waiting('b')
  await clock.advance(EVERY)
  expect(state.toasts).toEqual(['b needs you'])
  expect(state.sounds).toEqual([])
})

test('a sound that cannot play leaves the message and the panel working', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  let sessions = waiting()
  const state = terminal(on, new Map(), () => sessions)
  state.play = () => { throw new Error('no player') }
  await $.session.start(START)
  await clock.advance(EVERY)
  sessions = waiting('b')
  await clock.advance(EVERY)
  expect(state.toasts).toEqual(['b needs you'])
  const listed = state.listed
  await clock.advance(EVERY)
  expect(state.listed).toBe(listed + 1)
})

test('with the sound turned off, the message still shows', { options: { sound: false } }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  let sessions = waiting()
  const state = terminal(on, new Map(), () => sessions)
  await $.session.start(START)
  await clock.advance(EVERY)
  sessions = waiting('b')
  await clock.advance(EVERY)
  expect(state.toasts).toEqual(['b needs you'])
  expect(state.sounds).toEqual([])
})

test('with alerts turned off, there is neither message nor sound', { options: { alerts: false } }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  let sessions = waiting()
  const state = terminal(on, new Map(), () => sessions)
  await $.session.start(START)
  await clock.advance(EVERY)
  sessions = waiting('b')
  await clock.advance(EVERY)
  expect(state.toasts).toEqual([])
  expect(state.sounds).toEqual([])
})

test('files are shared by the open chats in the same folder, not by ended ones or worktrees', () => {
  const agent = (id: string, cwd: string, label: any = 'replied') => ({ id, name: id, cwd, project: '/w', label })
  const own = agent('a', '/w')
  const others = [agent('b', '/w', 'working'), agent('c', '/w', 'finished'), agent('d', '/w/.claude/worktrees/x'), agent('e', '/v')]
  expect(sharedBy([own, ...others], own)).toBe(2)
  expect(sharedBy([own], own)).toBe(1)
  // An ended chat that is selected still counts itself.
  const ended = agent('c', '/w', 'finished')
  expect(sharedBy([own, ended], ended)).toBe(2)
})

const FOLDERS = (...cwds: string[]) => JSON.stringify(cwds.map((cwd, i) => ({ sessionId: 'abc'[i], name: 'abc'[i], cwd, status: 'idle' })))

test('the panel says when the changed files are shared, and keeps them apart from the chat', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  let sessions = FOLDERS('/w', '/w')
  terminal(on, new Map(), () => sessions)
  await $.session.start(START)
  await clock.advance(EVERY)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^Shared by 2 chats in this folder$/ })).toBeDefined()
  const files = await ui.find({ key: 'files' })
  expect(files?.props.marginTop).toBe(1)
  expect(files?.text).toContain('FILES CHANGED')
  expect(files?.text).not.toContain('Context')

  sessions = FOLDERS('/w', '/v')
  await clock.advance(EVERY)
  expect(await ui.find({ type: 'Text', text: /Shared by/ })).toBeUndefined()
  await ui.unmount()
})

test('an alert is not lost when storage is busy', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  let sessions = waiting()
  const state = terminal(on, new Map(), () => sessions)
  await $.session.start(START)
  await clock.advance(EVERY)
  sessions = waiting('b')
  state.isStoreBusy = true
  await clock.advance(EVERY)
  expect(state.toasts).toEqual(['b needs you'])
  expect(state.sounds.length).toBe(1)
})

test('odd rows are skipped and the good ones still show', () => {
  const rows = [null, 7, 'x', [], {}, { sessionId: 5 }, { sessionId: 'ok', name: null, cwd: 9, status: {}, state: [] }]
  expect(parseAgents(JSON.stringify(rows)).map(a => a.id)).toEqual(['ok'])
  expect(parseAgents('[]')).toEqual([])
})

test('bad output from Claude shows a message, keeps the list, and recovers', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  let sessions = SESSIONS
  terminal(on, new Map(), () => sessions)
  await $.session.start(START)
  await clock.advance(EVERY)
  const ui = await $.ui.mount(PANE)
  for (const bad of ['', 'oops', '{"a":1}', '[{"other":1}]']) {
    sessions = bad
    await clock.advance(EVERY)
    expect(await ui.find({ type: 'Text', text: /Please update Sideglance/ })).toBeDefined()
    expect(await ui.find({ key: 'b' })).toBeDefined()
  }
  sessions = SESSIONS
  await clock.advance(EVERY)
  expect(await ui.find({ type: 'Text', text: /Please update/ })).toBeUndefined()
  await ui.unmount()
})

test('hundreds of chats and thousands of files still draw, in a very narrow panel too', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const many = JSON.stringify(Array.from({ length: 300 }, (_, i) => (
    { sessionId: `s${i}`, name: `chat ${i} \u{1F600} ${'long '.repeat(9)}`, cwd: `/w/p${i % 40}`, status: 'busy' }
  )))
  const state = terminal(on, new Map(), () => many)
  state.files = Array.from({ length: 5000 }, (_, i) => `?? dir/file ${i}.ts\0`).join('')
  state.usageFails = true
  await $.session.start(START)
  await clock.advance(EVERY)
  for (const bodyColumns of [1, 24, 44, 200]) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns } })
    expect(await ui.find({ type: 'Text', text: /could not draw/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /^300 working$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^5000 files since last commit$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^and 4997 more$/ })).toBeDefined()
    await ui.unmount()
  }
})

test('chats that need you come first, then working ones, and the summary counts both', () => {
  const rows = [
    { sessionId: 'done', state: 'done' }, { sessionId: 'idle', status: 'idle' }, { sessionId: 'busy', status: 'busy' },
    { sessionId: 'failed', state: 'failed' }, { sessionId: 'wait', status: 'waiting' }, { sessionId: 'stop', state: 'stopped' },
  ]
  const agents = parseAgents(JSON.stringify(rows))
  expect(agents.map(a => a.id)).toEqual(['wait', 'busy', 'failed', 'idle', 'done', 'stop'])
  expect(summaryOf(agents)).toBe('1 working · 1 needs you')
  expect(summaryOf([])).toBe('0 working')
})

test('exact limits: text that just fits, times that are just now, limits not known here', () => {
  expect(shorten('abcd', 4)).toBe('abcd')
  expect(shorten('abcde', 4)).toBe('abc…')
  expect(shorten('\u{1F600}\u{1F600}\u{1F600}', 2)).toBe('\u{1F600}…')
  expect(untilText(resetIn(0), NOW)).toBe('')
  expect(ageText(NOW, NOW + 9 * 60000)).toBe('')
  expect(ageText(NOW, NOW + 10 * 60000)).toBe('updated 10m ago')
  expect(ageText(NOW, NOW + 3 * HOUR)).toBe('updated 3h ago')
  expect(metersOf({ rateLimits: [
    { kind: 'something_new', percentUsed: 50 }, { kind: 'five_hour', percentUsed: 5, resetsAt: resetIn(0) },
  ] }, NOW)).toEqual([])
})

test('a stored action is checked before it is shown', () => {
  expect(noteOf({ action: 'editing\u001b a.ts', at: 1 })).toEqual({ action: 'editing  a.ts', at: 1 })
  for (const bad of [undefined, null, 'x', {}, { action: 'x' }, { at: 1 }, { action: 5, at: 1 }, { action: 'x', at: '1' }]) {
    expect(noteOf(bad)).toBeUndefined()
  }
})

test('line counts survive a renamed binary', () => {
  const files = parseFiles('R  b.png\0a.png\0 M a.ts\0')
  expect(withLines(files, '-\t-\t\0a.png\0b.png\x003\t1\ta.ts\0')).toEqual([
    { kind: 'renamed', path: 'b.png' }, { kind: 'edited', path: 'a.ts', added: 3, removed: 1 },
  ])
})

test('says why there are no files when Git cannot help, and recovers', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  state.gitExit = 128
  state.gitError = 'fatal: not a git repository (or any of the parent directories): .git'
  await $.session.start(START)
  await clock.advance(EVERY)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^This folder is not in Git\.$/ })).toBeDefined()
  state.gitError = 'fatal: something else'
  await clock.advance(EVERY)
  expect(await ui.find({ type: 'Text', text: /^Git could not read this folder\.$/ })).toBeDefined()
  state.gitExit = 0
  await clock.advance(EVERY)
  expect(await ui.find({ type: 'Text', text: /^No changes since last commit$/ })).toBeDefined()
  await ui.unmount()
})

test('a repository with no commit yet lists its files without line counts', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  state.files = 'A  first.ts\0'
  state.diff = '9\t0\tfirst.ts\0'
  state.diffExit = 128
  await $.session.start(START)
  await clock.advance(EVERY)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^\+ first\.ts$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\+9/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^and \d+ more$/ })).toBeUndefined()
  await ui.unmount()
})

test('runs only the commands SECURITY.md lists, Git without locks, hooks or monitor', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  await $.session.start(START)
  await clock.advance(EVERY)
  // Nothing changed, so there is nothing to count.
  expect(state.runs.some(r => r.argv.includes('diff'))).toBe(false)
  state.files = ' M a.ts\0'
  await clock.advance(EVERY)
  expect(state.runs.some(r => r.argv.includes('diff'))).toBe(true)
  for (const { argv, init } of state.runs) {
    expect(init.timeoutMs).toBeGreaterThan(0)
    if (argv[0] === 'claude') {
      expect(argv).toEqual(['claude', 'agents', '--json', '--all'])
      continue
    }
    expect(argv.slice(0, 5)).toEqual(['git', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null'])
    expect(['status', 'diff']).toContain(argv[5])
    expect(init.env.GIT_OPTIONAL_LOCKS).toBe('0')
    expect(init.cwd).toBe('/w/api')
  }
})

test('when sessions cannot be listed it says so, keeps the list, and recovers', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  await $.session.start(START)
  await clock.advance(EVERY)
  const ui = await $.ui.mount(PANE)
  state.claudeExit = 1
  await clock.advance(EVERY)
  expect(await ui.find({ type: 'Text', text: /^Could not list sessions\. Retrying\.$/ })).toBeDefined()
  expect(await ui.find({ key: 'b' })).toBeDefined()
  state.claudeExit = 0
  await clock.advance(EVERY)
  expect(await ui.find({ type: 'Text', text: /Retrying/ })).toBeUndefined()
  await ui.unmount()
})

test('a slow check never overlaps another, and Git then rests ten times as long', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  let release = () => {}
  state.hold = new Promise<void>(resolve => { release = resolve })
  await $.session.start(START)
  await clock.advance(6000)
  expect(state.listed).toBe(1)
  expect(state.git).toBe(1)
  state.hold = undefined
  release()
  // It took 6 seconds, so Git rests for 60 while the sessions are still checked.
  await clock.advance(54000)
  expect(state.listed).toBeGreaterThan(10)
  expect(state.git).toBe(1)
  await clock.advance(11000)
  expect(state.git).toBeGreaterThan(1)
})

const every = async ($: any, on: any) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  await $.session.start(START)
  await clock.advance(0)
  const first = state.listed
  await clock.advance(60000)
  return state.listed - first
}
test('refreshes every 5 seconds by default', async ($, on) => { expect(await every($, on)).toBe(12) })
for (const [refreshSeconds, times] of [['3', 20], ['5', 12], ['7', 8], ['10', 6], ['30', 2], ['60', 1], ['61', 12], ['fast', 12], ['', 12]] as const) {
  test(`refreshes ${times} times a minute when set to "${refreshSeconds}"`, { options: { refreshSeconds } }, async ($, on) => {
    expect(await every($, on)).toBe(times)
  })
}

test('any speed from 3 to 60 seconds works, one saved as text by 1.0.0 too, and the rest fall back to 5', () => {
  for (const [value, seconds] of [[3, 3], [7, 7], [60, 60], ['10', 10], ['30', 30], [7.4, 7], [7.5, 8]] as const) {
    expect(refreshMsOf(value)).toBe(seconds * 1000)
  }
  for (const bad of [undefined, null, '', ' ', 'fast', 0, 2, 2.9, 61, 60.1, -5, NaN, Infinity, true, [], [7], {}]) {
    expect(refreshMsOf(bad)).toBe(5000)
  }
})

for (const seconds of [3, 7, 60]) {
  test(`at ${seconds} seconds two terminals still give one alert and one sound`, { options: { refreshSeconds: `${seconds}` } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let sessions = waiting()
    const stored = new Map<string, unknown>()
    const state = terminal(on, stored, () => sessions)
    await $.session.start(START)
    await clock.advance(seconds * 1000)
    // The other terminal noticed the same wait just after this one's last look.
    stored.set('alert:b', NOW + seconds * 1000)
    stored.set('alert:sound', NOW + seconds * 1000)
    sessions = waiting('b')
    await clock.advance(seconds * 1000)
    expect(state.toasts).toEqual([])
    expect(state.sounds).toEqual([])
    // A later wait is a new one.
    sessions = waiting()
    await clock.advance(seconds * 3000)
    sessions = waiting('b')
    await clock.advance(seconds * 1000)
    expect(state.toasts).toEqual(['b needs you'])
    expect(state.sounds.length).toBe(1)
  })
}

test('a run without a screen checks nothing', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  await $.session.start({ ...START, isInteractive: false })
  await clock.advance(30000)
  expect(state.runs).toEqual([])
})

test('/sideglance opens the panel and refreshes it at once', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  const result = await $.command.run({ command: 'sideglance', args: '' } as never)
  await clock.advance(0)
  expect(state.opened).toEqual(['sideglance'])
  expect(state.listed).toBe(1)
  expect(result.text).toBe('Sideglance opened.')
})

test('the latest action is shared once a second at most, never a subagent\'s, and a busy store stops no tool', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  await $.session.start(START)
  await clock.advance(0)
  const action = () => (state.stored.get('note:a') as any)?.action
  await $.tool.call({ tool: 'Bash', command: 'x', agentId: 'sub' })
  await clock.advance(0)
  expect(action()).toBeUndefined()
  await $.tool.call({ tool: 'Bash', command: 'x' })
  await $.tool.call({ tool: 'Read', file_path: '/w/a.ts' })
  await clock.advance(0)
  expect(action()).toBe('running a command')
  await clock.advance(EVERY)
  expect(action()).toBe('reading a.ts')
  // Shared already: not written again.
  const writes = state.writes
  await clock.advance(9000)
  expect(state.writes).toBe(writes)
  state.isStoreBusy = true
  expect((await $.tool.call({ tool: 'Bash', command: 'x' })).text).toBe('ok')
})

test('without limits to show there is no usage section', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  terminal(on)
  await $.session.start(START)
  await clock.advance(EVERY)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /USAGE/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Looking for sessions/ })).toBeUndefined()
  await ui.unmount()
})

test('before the first check it says it is looking', async ($, on) => {
  mock.clock(on, { now: NOW })
  terminal(on)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^Looking for sessions\.\.\.$/ })).toBeDefined()
  await ui.unmount()
})

test('only the selected row is marked and bright, and only waiting chats are bold', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  terminal(on, new Map(), () => SESSIONS.replace('"busy"', '"waiting"').replace('Review backend', 'r'.repeat(80)))
  await $.session.start(START)
  await clock.advance(EVERY)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^›✓ $/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^ ◐ $/ })).toBeDefined()
  const [a, b] = [await ui.find({ key: 'a' }), await ui.find({ key: 'b' })]
  expect([a?.props.dimColor, a?.props.autoFocus]).toEqual([false, true])
  expect([b?.props.dimColor, b?.props.autoFocus]).toEqual([true, undefined])
  // The mark, the name, a space and the label fill the row exactly.
  expect(3 + [...(a?.text ?? '')].length + ' '.length + 'this chat · replied'.length).toBeLessThanOrEqual(44)
  expect([...(a?.text ?? '')].length).toBeGreaterThan(15)
  expect((await ui.find({ type: 'Text', text: /^needs you$/ }))?.props.bold).toBe(true)
  expect((await ui.find({ type: 'Text', text: /^this chat · replied$/ }))?.props.bold).toBe(false)
  await ui.unmount()
})

test('bars turn yellow at 70% and red at 90%, and keep their size', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  await $.session.start(START)
  for (const [percentUsed, color] of [[69, 'success'], [70, 'warning'], [89, 'warning'], [90, 'error']] as const) {
    state.limits = [{ kind: 'five_hour', percentUsed }]
    await clock.advance(EVERY)
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 36 } })
    const row = await ui.find({ type: 'Text', text: /^5-hour/ })
    expect((row?.text.match(/[█░]/g) ?? []).length).toBe(8)
    const bars = await ui.findAll({ type: 'Text', text: /^█+$/ })
    expect(bars[0]?.props.color).toBe(color)
    await ui.unmount()
  }
})

test('the panel opens by itself, once, and /sideglance is there to reopen it', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  await $.session.start(START)
  await clock.advance(9000)
  expect(state.opened).toEqual(['sideglance'])
  expect(state.commands).toEqual(['sideglance'])
})

test('a chat that waits again later alerts again', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  let sessions = waiting()
  const state = terminal(on, new Map(), () => sessions)
  await $.session.start(START)
  await clock.advance(EVERY)
  for (const times of [1, 2]) {
    sessions = waiting('b')
    await clock.advance(EVERY)
    expect(state.toasts.length).toBe(times)
    expect(state.sounds.length).toBe(times)
    sessions = waiting()
    await clock.advance(30000)
  }
})

test('a click during a slow check is answered as soon as that check ends', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  await $.session.start(START)
  await clock.advance(0)
  const ui = await $.ui.mount(PANE)
  let release = () => {}
  state.hold = new Promise<void>(resolve => { release = resolve })
  await clock.advance(EVERY)
  await ui.press({ key: 'b' })
  expect(await ui.find({ type: 'Text', text: /^FILES CHANGED · api$/ })).toBeDefined()
  state.hold = undefined
  release()
  await clock.advance(0)
  expect(await ui.find({ type: 'Text', text: /^FILES CHANGED · web$/ })).toBeDefined()
  await ui.unmount()
})

test('an action does not come back after its turn or its session has ended', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'x' })
  await $.tool.call({ tool: 'Read', file_path: '/w/a.ts' })
  await $.turn.complete({ reason: 'answer', text: 'done' } as never)
  await clock.advance(9000)
  expect(state.stored.has('note:a')).toBe(false)
  await $.tool.call({ tool: 'Bash', command: 'x' })
  await clock.advance(0)
  expect(state.stored.has('note:a')).toBe(true)
  await ($ as any).session.end({ reason: 'prompt_input_exit', sessionId: 'a' })
  expect(state.stored.has('note:a')).toBe(false)
})

const SMALL = { ...PANE, props: { ...PANE.props, bodyColumns: 96, placement: 'inline', scroll: { offset: 0, bodyRows: 11 } } } as const

test('above the message box the limits are one line under the heading, not a section', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  state.limits = [
    { kind: 'five_hour', percentUsed: 30, resetsAt: resetIn(2) },
    { kind: 'seven_day', percentUsed: 24, resetsAt: resetIn(76) },
  ]
  await $.session.start(START)
  await clock.advance(0)
  const ui = await $.ui.mount(SMALL)
  expect(await ui.find({ type: 'Text', text: /^5-hour 30% in 2h 0m · Weekly 24% in 3d 4h$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /USAGE/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /may run out/ })).toBeUndefined()
  await ui.unmount()
  // Beside the chat nothing changes.
  const full = await $.ui.mount(PANE)
  expect(await full.find({ type: 'Text', text: /^USAGE · whole account$/ })).toBeDefined()
  expect(await full.find({ type: 'Text', text: /30% in/ })).toBeUndefined()
  await full.unmount()
})

test('the one line keeps the warning, the colours and the age, and goes when there are no limits', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const state = terminal(on)
  state.limits = [
    { kind: 'five_hour', percentUsed: 75, resetsAt: resetIn(2) },
    { kind: 'seven_day', percentUsed: 95 },
  ]
  await $.session.start(START)
  await clock.advance(11 * 60000)
  state.limits = [
    { kind: 'five_hour', percentUsed: 75, resetsAt: resetIn(3) },
    { kind: 'seven_day', percentUsed: 95 },
  ]
  await clock.advance(EVERY)
  const ui = await $.ui.mount(SMALL)
  expect(await ui.find({ type: 'Text', text: /^5-hour 75% in 2h 49m, may run out in 44m · Weekly 95% · updated 11m ago$/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /^75%$/ }))?.props.color).toBe('warning')
  expect((await ui.find({ type: 'Text', text: /^95%$/ }))?.props.color).toBe('error')
  expect((await ui.find({ type: 'Text', text: /^, may run out in 44m$/ }))?.props.color).toBe('warning')
  state.limits = []
  await clock.advance(EVERY)
  expect(await ui.find({ type: 'Text', text: /5-hour|Weekly|updated/ })).toBeUndefined()
  await ui.unmount()
})
