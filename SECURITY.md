# Security and privacy

Like every Claude Code plugin of this kind, the panel's code runs on your
computer with your permissions. It is short; please read it before installing.

## What it runs

Only these commands, only while the panel is visible:

| Command | Why |
|---|---|
| `claude agents --json --all` | List your sessions and their status |
| `git status` | List changed files in the selected session's project |
| `git diff --numstat` | Count the lines added and removed |

For an alert it asks Claude Code to play one short sound file that comes with the plugin.

It also asks Claude Code for the usage figures it already holds.

## What it does not do

- No network requests and no model calls.
- It does not read your conversations or show the contents of your files.
- It does not approve, block or change anything Claude does.
- It writes nothing to your projects.

## What it stores

In Claude Code's own plugin storage, on your computer:

- For each working session, its latest action (such as "editing login.ts" or
  "running a command"). Never commands, search terms, web addresses or file
  contents. Removed when the turn ends.
- For each session, how full its context is, as a percentage and a time. Removed when
  the session ends.
- When an alert was last shown, so that only one terminal shows it.

Anything left behind is removed after a day, or a week for context. Claude Code also keeps the panel's
last view as part of the session's state.

To know the latest action, the panel is told about each tool call. It passes every
call on unchanged.

## Precautions

- Commands run without a shell and with a time limit, so a file or session name
  cannot become a command.
- Git runs without locks, hooks, the file-system monitor, external diff tools or
  text converters. Git content filters set in a repository's own
  configuration can still run, as they do for any `git status`.
- Control and text-direction characters are removed from names before display.

Session, project and file names are visible in the panel. Check them before
sharing a screenshot.

## Report a problem

Please use "Report a vulnerability" in this repository's Security tab, not a public issue.
