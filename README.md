# Sideglance for Claude Code

**See every Claude Code chat in one small panel, without using a single token.**

Which one is working, which one is waiting for you, and are you about to hit your
limit? The panel sits beside your chat and answers all three at a glance.

<img src="docs/panel.png" width="440" alt="The panel: chats grouped by project with their status, usage limits, and the selected chat's context and changed files">

*Sample data.*

- **Uses no tokens.** It never calls a model.
- **Private.** It makes no network requests. Everything stays on your computer.
- **Read-only.** It never changes your code or your sessions.

## Install

You need a recent version of Claude Code (built and tested on 2.1.358, macOS).
In a Claude Code terminal, type:

```
/plugin install sideglance --marketplace hnandwana/sideglance
```

The panel opens by itself in a wide window (144 columns or more). In a smaller
one, type `/sideglance`. Under 110 columns it sits above the message box.

Claude Code may warn that the plugin "may approve or rewrite" tool calls because
it could not check this automatically. It does not: see [SECURITY.md](SECURITY.md).

## Use

Click a session to see its context and the changed files in its project. Everything below
the second `›` belongs to the selected session, and `this chat` marks the one in this terminal.

| Status | Meaning |
|---|---|
| `working` | Busy right now |
| `needs you` | Waiting for your permission or an answer |
| `replied` | Has answered; your turn |
| `finished` | A background task is done |
| `failed` / `stopped` | A background task ended early |

Under a working session you see its latest action. Sessions that were open before
you installed the panel need `/reload-plugins` to share it.

With the keyboard:

| Key | What it does |
|---|---|
| `Ctrl+X` then `Tab` | Enters the panel |
| `↑` `↓` | Move between sessions; past the last one they scroll a long panel |
| `Enter` | Selects the session |
| `Esc` | Goes back to your chat |

The 5-hour and weekly limits are for your whole account. Context belongs to one chat,
and says "not known yet" until that chat has replied with the panel installed.

| File mark | Meaning |
|---|---|
| `+` | New |
| `~` | Edited |
| `-` | Deleted |
| `>` | Renamed |

## Settings

Change these in `/config`:

| Setting | Default | What it does |
|---|---|---|
| Alerts | on | Shows a message when another session starts waiting for you |
| Alert sound | on | Plays a short sound when any session does, this one included (macOS) |
| Refresh every | 3 seconds | 3, 5, 10 or 30 |

## Performance

Measured on one Mac with three other sessions open and the default 3-second refresh:

| Idle Claude Code | CPU, of one core | Memory |
|---|---|---|
| Without the panel | 0.3% | about 220 MB |
| With the panel visible | about 3% | about 250 MB |

- Each terminal with a visible panel does its own checks. A hidden panel does none.
- Checking Git took about 75 ms in a test project of 30,000 files. When a check takes
  over 0.3 seconds, the panel waits ten times as long before the next one.
- To use less, raise "Refresh every" in `/config`.

## Good to know

- Changed files come from Git, so the project must be a Git repository. The list
  is everything changed since the last commit there, whoever changed it, not only Claude's edits.
  Chats in the same folder show the same list. Start one with `claude -w name` to give it
  its own copy of the project.
- Usage may be missing until the chat's first reply, and updates as you use that chat.
  Limits are shown only on plans that report them.
- "may run out in 45m" under a limit is an estimate from your average pace since the last
  reset. It stays hidden early on, and when the limit should last.
- Alerts and updates run only while the panel is visible.
- In a very large repository the file list updates less often, to stay light.
- With several terminals open, an alert shows in one of them.
- Tested on macOS only so far. Reports from Windows and Linux are welcome.
- There is no "percent done" or time left. Claude does not know, so it would be a guess.

## Update

```
claude plugin update sideglance@sideglance
```

Then restart Claude Code.

## Turn off or remove

```
claude plugin disable sideglance
claude plugin uninstall sideglance
```

## Develop

```
claude --plugin-dir .        # run from this folder
claude plugin validate .
claude plugin test .
```

`hooks/register.tsx` draws the panel and runs the commands. `hooks/logic.ts` turns
their output into data. `tests/` covers both.

## License

[MIT](LICENSE) © Harsh Nandwana. This is an unofficial community project, not made or endorsed by Anthropic.
