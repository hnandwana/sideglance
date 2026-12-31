import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ChangedFile, Label, Meter, Note, Snapshot } from '../types'
import {
  actionOf, ageText, barOf, clean, contextMeter, contextOf, folderOf, gitRestMs, groupByProject, metersOf, newlyWaiting,
  nextRow, noteOf, parseAgents, parseFiles, refreshMsOf, sharedBy, shorten, summaryOf, withLines,
} from './logic'

const PANE = { id: 'sideglance', title: 'Agents', columns: 44 } as const

const EMPTY: Snapshot = {
  agents: [], own: '', selected: '', limits: [], context: contextMeter(undefined), usageAge: '', notes: {}, files: [], note: '', error: '',
}
// Change the shape's name when Snapshot's fields change: old stored values are then dropped.
const snapshot = atom({ plugin: 'sideglance', key: 'snapshot' } as const, EMPTY, { shape: 'snapshot-6' })
const picked = atom({ plugin: 'sideglance', key: 'picked' } as const, '')

type Look = { icon: string; color: 'warning' | 'success' | 'error' | 'claude' | 'inactive' }
const LOOK: Record<Label, Look> = {
  'needs you': { icon: '◐', color: 'warning' },
  working: { icon: '●', color: 'claude' },
  replied: { icon: '✓', color: 'success' },
  finished: { icon: '✓', color: 'inactive' },
  failed: { icon: '✗', color: 'error' },
  stopped: { icon: '■', color: 'inactive' },
}
const FILE_LOOK: Record<ChangedFile['kind'], Look> = {
  new: { icon: '+', color: 'success' },
  edited: { icon: '~', color: 'warning' },
  deleted: { icon: '-', color: 'error' },
  renamed: { icon: '>', color: 'claude' },
}

// Read-only git: no locks, and none of the programs a repository's settings can name here.
const GIT = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null']
const GIT_ENV = { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' }

async function changedFiles($: EngineInterface, cwd: string): Promise<{ files: ChangedFile[]; note: string }> {
  const init = { cwd, timeoutMs: 5000, env: GIT_ENV }
  try {
    const status = await $.process.run(
      [...GIT, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=dirty'], init,
    )
    if (status.exitCode !== 0) {
      const isMissing = status.stderr.includes('not a git repository')
      return { files: [], note: isMissing ? 'This folder is not in Git.' : 'Git could not read this folder.' }
    }
    const files = parseFiles(status.stdout)
    if (files.length === 0) return { files, note: '' }
    // Fails in a repository with no commit yet; the files are then shown without counts.
    const lines = await $.process.run(
      [...GIT, 'diff', '--numstat', '-z', '--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty', 'HEAD'], init,
    )
    return { files: lines.exitCode === 0 ? withLines(files, lines.stdout) : files, note: '' }
  } catch {
    return { files: [], note: 'Git could not read this folder.' }
  }
}

/** What Claude Code already knows about usage; asking for it sends no request. */
async function usageOf($: EngineInterface): Promise<{ limits: Meter[]; percent?: number }> {
  try {
    const usage = await $.session.usage()
    const percent = usage.context.percent
    return { limits: metersOf(usage, await $.clock.now()), percent: percent === undefined ? undefined : Math.round(percent) }
  } catch {
    return { limits: [] }
  }
}

let shared: { id: string; percent?: number } = { id: '' }

/** Lets the other panels show this session's context. Writes only when it has changed. */
async function shareContext($: EngineInterface, id: string, percent: number | undefined) {
  const last = shared
  if (last.id === id && last.percent === percent) return
  shared = { id, percent }
  try {
    if (percent !== undefined) await $.store.set(`context:${id}`, { percent, at: await $.clock.now() })
    // Compacted. A chat just resumed has no figure yet either; its stored one still holds.
    else if (last.id === id) await $.store.delete(`context:${id}`)
  } catch {
    // Storage was busy: try again next time.
    shared = last
  }
}

async function contextFor($: EngineInterface, id: string): Promise<number | undefined> {
  try {
    return contextOf(await $.store.get(`context:${id}`))?.percent
  } catch {
    return undefined
  }
}

let lastGit: { cwd: string; restUntil: number; changes: { files: ChangedFile[]; note: string } } | undefined

/** `changedFiles`, checked less often where a large repository makes it slow. */
async function restedFiles($: EngineInterface, cwd: string) {
  const start = await $.clock.now()
  if (lastGit?.cwd === cwd && start < lastGit.restUntil) return lastGit.changes
  const changes = await changedFiles($, cwd)
  const end = await $.clock.now()
  lastGit = { cwd, changes, restUntil: end + gitRestMs(end - start) }
  return changes
}

async function readNotes($: EngineInterface, ids: string[]): Promise<Record<string, Note>> {
  const notes: Record<string, Note> = {}
  try {
    for (const id of ids) {
      const note = noteOf(await $.store.get(`note:${id}`))
      if (note) notes[id] = note
    }
  } catch {
    // The panel is still useful without them.
  }
  return notes
}

async function collect($: EngineInterface, own: string): Promise<Snapshot> {
  const before = await read($, snapshot)
  let json: string
  try {
    const out = await $.process.run(['claude', 'agents', '--json', '--all'], { timeoutMs: 10000 })
    if (out.exitCode !== 0) throw new Error('claude agents failed')
    json = out.stdout
  } catch {
    return { ...before, own, error: 'Could not list sessions. Retrying.' }
  }
  try {
    const agents = parseAgents(json)
    const wanted = await read($, picked)
    const agent = agents.find(a => a.id === wanted) ?? agents.find(a => a.id === own) ?? agents[0]
    const changes = agent ? await restedFiles($, agent.cwd) : { files: [], note: '' }
    const usage = await usageOf($)
    await shareContext($, own, usage.percent)
    const live = !agent || agent.id === own ? usage.percent : undefined
    const context = contextMeter(live ?? await contextFor($, agent?.id ?? own))
    return {
      agents,
      own,
      selected: agent?.id ?? '',
      limits: usage.limits,
      context,
      usageAge: ageText(usageAt, await $.clock.now()),
      notes: await readNotes($, agents.filter(a => a.label === 'working').map(a => a.id)),
      error: '',
      ...changes,
    }
  } catch {
    return { ...before, own, error: 'Claude Code has changed. Please update Sideglance.' }
  }
}

const NOTE_GAP_MS = 1000
const DAY_MS = 24 * 60 * 60 * 1000
let usageAt = 0
let action = ''
let isNoteDue = false
let noteAt = 0

/** Shares this session's latest action, at most once a second. */
async function shareNote($: EngineInterface) {
  const now = await $.clock.now()
  if (!isNoteDue || now - noteAt < NOTE_GAP_MS) return
  isNoteDue = false
  noteAt = now
  const note: Note = { action, at: now }
  await $.store.set(`note:${await $.session.id()}`, note)
}

/** Removes what sessions left behind when they ended without a goodbye. */
async function removeOld($: EngineInterface) {
  const now = await $.clock.now()
  for (const key of await $.store.keys()) {
    const value = await $.store.get(key)
    const isContext = key.startsWith('context:')
    const at = key.startsWith('alert:') ? Number(value) : (isContext ? contextOf(value) : noteOf(value))?.at ?? 0
    // An open chat can sit unused for days with its context unchanged.
    if (!(now - at < (isContext ? 7 : 1) * DAY_MS)) await $.store.delete(key)
  }
}

/** True for the one terminal that gets to show this alert. */
async function claimAlert($: EngineInterface, id: string): Promise<boolean> {
  try {
    const now = await $.clock.now()
    const held = await $.store.get(`alert:${id}`, { isVersioned: true })
    if (typeof held.value === 'number' && now - held.value < alertGapMs) return false
    return (await $.store.set(`alert:${id}`, now, { ifVersion: held.version })).isSet
  } catch {
    // Storage was busy. An alert shown twice is better than one nobody sees.
    return true
  }
}

let isBusy = false
let isAskedAgain = false
let hasAlerts = true
let hasSound = true
let alertGapMs = 10000

async function refresh($: EngineInterface) {
  // One refresh at a time; a click during one gets another straight after.
  if (isBusy) {
    isAskedAgain = true
    return
  }
  isBusy = true
  try {
    do {
      isAskedAgain = false
      const own = await $.session.id()
      const next = await collect($, own)
      const before = await read($, snapshot)
      if (JSON.stringify(before) === JSON.stringify(next)) continue
      await update($, snapshot, () => next)
      if (!hasAlerts) continue
      for (const agent of newlyWaiting(before.agents, next.agents, own)) {
        if (await claimAlert($, agent.id)) $.ui.toast(`${shorten(agent.name, 40)} needs you`)
      }
      // Heard from another window, so this chat counts too. One terminal plays it.
      if (hasSound && newlyWaiting(before.agents, next.agents, '').length > 0 && await claimAlert($, 'sound')) {
        void $.audio.play({ asset: 'sounds/needs-you.wav' }).catch(() => {})
      }
    } while (isAskedAgain)
  } finally {
    isBusy = false
  }
}

/** A closed or hidden panel does no work. */
async function refreshIfShown($: EngineInterface) {
  const panes = await $.ui.panes()
  if (panes.some(p => p.id === PANE.id && p.isShown && p.isPlaced)) await refresh($)
}

/** The session the panel's highlight is on, while it has the keyboard. */
let highlighted = ''

/** Moves the highlight one row. False when there is no row to go to. */
async function moveBy($: EngineInterface, by: 1 | -1): Promise<boolean> {
  const { agents, selected } = await read($, snapshot)
  const ids = groupByProject(agents).flatMap(group => group.agents.map(a => a.id))
  const id = nextRow(ids, highlighted, selected, by)
  if (id === undefined) return false
  const moved = await $.ui.focus({ requestId: PANE.id, key: id })
  if (moved.deny !== undefined) return false
  highlighted = id
  return true
}

export const register: Register = (on, options) => {
  hasAlerts = options.alerts !== false
  hasSound = options.sound !== false
  const refreshMs = refreshMsOf(options.refreshSeconds)
  // Terminals notice the same wait up to one refresh apart.
  alertGapMs = refreshMs * 2 + 4000

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    usageAt = await $.clock.now()
    void removeOld($).catch(() => {})
    if (!e.isInteractive) return started
    await $.command.register({ name: 'sideglance', description: 'Show all Claude sessions, usage and changed files' })
    void $.ui.open(PANE)
    void refresh($)
    $.clock.every(refreshMs, () => {
      void (async () => {
        await shareNote($).catch(() => {})
        await refreshIfShown($)
      })().catch(() => {})
    })
    return started
  })

  // Watches only: every call goes on unchanged, whatever happens to the note.
  on('tool.call', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const words = actionOf(e.tool, e as unknown as Record<string, unknown>)
    if (words !== undefined) {
      action = words
      isNoteDue = true
      void shareNote($).catch(() => {})
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    usageAt = await $.clock.now()
    if (e.agentId === undefined) {
      action = ''
      isNoteDue = false
      void (async () => {
        const id = await $.session.id()
        await shareContext($, id, (await usageOf($)).percent)
        await $.store.delete(`note:${id}`)
      })().catch(() => {})
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // `/resume`, `/clear` and the like: this terminal now holds another chat.
  on('session.load', async ($, e, next) => {
    const loaded = await next(e)
    if (loaded.id !== undefined) {
      action = ''
      isNoteDue = false
      void refreshIfShown($).catch(() => {})
    }
    return loaded
  }).catch(($, e, next) => next(e))

  on('session.end', async ($, e, next) => {
    // `unload` is a plugin reload: the chat itself is still open.
    if (e.reason !== 'unload') {
      await $.store.delete(`note:${e.sessionId}`)
      await $.store.delete(`context:${e.sessionId}`)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.focus', { requestId: 'sideglance' }, async ($, e, next) => {
    const moved = await next(e)
    if (moved.deny === undefined) highlighted = e.element ?? ''
    return moved
  }).catch(($, e, next) => next(e))

  // Past the first or last session an arrow goes on, and scrolls the panel.
  on('ui.key', { component: 'Pane', requestId: 'sideglance', key: 'up' }, async ($, e, next) =>
    !e.ctrl && !e.shift && !e.meta && await moveBy($, -1) ? {} : next(e),
  ).catch(($, e, next) => next(e))
  on('ui.key', { component: 'Pane', requestId: 'sideglance', key: 'down' }, async ($, e, next) =>
    !e.ctrl && !e.shift && !e.meta && await moveBy($, 1) ? {} : next(e),
  ).catch(($, e, next) => next(e))

  on('command.run', { command: 'sideglance' }, async $ => {
    await $.ui.open(PANE)
    await refresh($)
    return { text: 'Sideglance opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: 'sideglance' }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const { agents, own, selected, limits, context, usageAge, notes, files, note, error } = await read($, snapshot)
    const width = Math.max(24, e.props.bodyColumns)
    const groups = groupByProject(agents)
    const current = agents.find(a => a.id === selected)
    const used = 2 + agents.length + agents.filter(a => notes[a.id]?.action).length + groups.length * 2 + (limits.length ? limits.length + limits.filter(m => m.warning).length + 2 : 0) + 9
    const shown = files.slice(0, Math.max(3, e.props.scroll.bodyRows - used))
    const markOf = (id: string) => (id === own ? 'this chat · ' : '')
    const sharers = current ? sharedBy(agents, current) : 0
    const isShared = sharers > 1 && note === ''
    const countOf = (n: number) => (n === 0 ? 'No changes' : n === 1 ? '1 file' : `${n} files`)
    const colorOf = (percent: number) => (percent >= 90 ? 'error' : percent >= 70 ? 'warning' : 'success')
    // Above the message box only about ten rows show, so the limits take one, at the top.
    const isInline = e.props.placement === 'inline'
    const barWidth = Math.max(6, Math.min(12, width - 28))
    const meterRow = (m: Meter) => {
      const percent = m.percent ?? 0
      const bar = barOf(percent, barWidth)
      return (
        <Text wrap="truncate-end">
          {m.name.padEnd(8)}<Text color={colorOf(percent)}>{bar.full}</Text><Text dimColor>{bar.empty}</Text>
          {(m.percent === undefined ? '-' : `${m.percent}%`).padStart(5)}<Text dimColor>{`  ${m.note}`}</Text>
        </Text>
      )
    }
    const whose = current?.id === own ? ' · this chat' : ''

    return (
      <Box flexDirection="column" width={width}>
        <Box justifyContent="space-between">
          <Text bold>AGENTS</Text>
          <Text dimColor>{summaryOf(agents)}</Text>
        </Box>
        {isInline && limits.length > 0 && (
          <Text wrap="truncate-end">
            {limits.map((m, i) => (
              <Text>
                {`${i > 0 ? ' · ' : ''}${m.name} `}<Text color={colorOf(m.percent ?? 0)}>{`${m.percent}%`}</Text><Text dimColor>{m.note && ` ${m.note}`}</Text>
                {m.warning && <Text color="warning">{`, ${m.warning}`}</Text>}
              </Text>
            ))}
            <Text dimColor>{usageAge && ` · ${usageAge}`}</Text>
          </Text>
        )}
        {agents.length === 0 && error === '' && <Text dimColor>Looking for sessions...</Text>}
        {groups.map(group => (
          <Box key={`group-${group.project}`} flexDirection="column" marginTop={1}>
            <Text bold color="suggestion" wrap="truncate-end">{folderOf(group.project)}</Text>
            {group.agents.map(a => (
              <Box key={`row-${a.id}`} flexDirection="column">
                <Box justifyContent="space-between">
                  <Box>
                    <Text color={LOOK[a.label].color}>{a.id === selected ? '›' : ' '}{LOOK[a.label].icon} </Text>
                    <Button
                      key={a.id}
                      plain
                      autoFocus={a.id === selected ? true : undefined}
                      label={shorten(a.name, width - markOf(a.id).length - a.label.length - 5)}
                      dimColor={a.id !== selected}
                      onPress={async () => {
                        lastGit = undefined
                        await update($, picked, () => a.id)
                        await refresh($)
                      }}
                    />
                  </Box>
                  <Text color={LOOK[a.label].color} bold={a.label === 'needs you'}><Text dimColor>{markOf(a.id)}</Text>{a.label}</Text>
                </Box>
                {notes[a.id]?.action && <Text dimColor wrap="truncate-end">{`   ${notes[a.id]?.action}`}</Text>}
              </Box>
            ))}
          </Box>
        ))}
        {!isInline && limits.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Box justifyContent="space-between">
              <Text><Text bold>USAGE</Text><Text dimColor> · whole account</Text></Text>
              <Text dimColor>{usageAge}</Text>
            </Box>
            {limits.map(m => (
              <Box flexDirection="column">
                {meterRow(m)}
                {m.warning && <Text color="warning" wrap="truncate-end">{`${' '.repeat(8)}${m.warning}`}</Text>}
              </Box>
            ))}
          </Box>
        )}
        {current && (
          <Box flexDirection="column" marginTop={1}>
            <Text wrap="truncate-end"><Text bold>{`› ${shorten(current.name, width - whose.length - 2)}`}</Text><Text dimColor>{whose}</Text></Text>
            {meterRow(context)}
          </Box>
        )}
        {current && (
          <Box key="files" flexDirection="column" marginTop={1}>
            <Text wrap="truncate-end"><Text bold>FILES CHANGED</Text><Text color="suggestion">{` · ${folderOf(current.project)}`}</Text></Text>
            <Text dimColor>{note || `${countOf(files.length)} since last commit`}</Text>
            {isShared && <Text dimColor>{`Shared by ${sharers} chats in this folder`}</Text>}
            {shown.map(f => (
              <Box justifyContent="space-between" gap={1}>
                <Text wrap="truncate-start"><Text color={FILE_LOOK[f.kind].color}>{FILE_LOOK[f.kind].icon}</Text>{` ${clean(f.path)}`}</Text>
                {f.added !== undefined && (
                  <Box flexShrink={0}>
                    <Text color="success">{`+${f.added} `}</Text><Text color="error">{`-${f.removed}`}</Text>
                  </Box>
                )}
              </Box>
            ))}
            {files.length > shown.length && <Text dimColor>{`and ${files.length - shown.length} more`}</Text>}
          </Box>
        )}
        {error !== '' && <Text color="warning">{error}</Text>}
      </Box>
    )
  }).catch(($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text color="warning">Sideglance could not draw. Please update it or report this.</Text>
  })
}
