export type Label = 'needs you' | 'working' | 'replied' | 'finished' | 'failed' | 'stopped'
export type Agent = { id: string; name: string; cwd: string; project: string; label: Label }
export type ChangedFile = {
  kind: 'new' | 'edited' | 'deleted' | 'renamed'
  path: string
  /** Lines added and removed. Absent for untracked and binary files. */
  added?: number
  removed?: number
}
/** `percent` is absent while it is not known. */
export type Meter = { name: string; percent?: number; note: string; warning?: string }
/** What a session shares with the other panels: its latest action. */
export type Note = { action: string; at: number }
/** What a session shares about its own context window. */
export type Context = { percent: number; at: number }
export type Snapshot = {
  agents: Agent[]
  /** The id of the session this panel is in. */
  own: string
  selected: string
  /** The account's limits. */
  limits: Meter[]
  /** The selected session's. */
  context: Meter
  /** How old the usage figures are, or "" while they are recent. */
  usageAge: string
  /** By session id. */
  notes: Record<string, Note>
  files: ChangedFile[]
  /** Shown in place of the file list, e.g. when the folder is not in git. */
  note: string
  error: string
}

declare module 'claude-code' {
  interface PluginState {
    'sideglance': { snapshot: Shaped<Snapshot>; picked: string }
  }
}
