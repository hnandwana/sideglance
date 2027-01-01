# Sideglance

A side panel for Claude Code that shows all your open chats: which are working, which
are done, and which are waiting for you.

![Claude Code with a chat on the left and Sideglance on the right, listing three chats, usage limits and changed files](docs/overview.png)

It also shows how close you are to your usage limits, how full a chat's context is, and
which files have changed. It never calls a model, so it uses no tokens.

(The chats and numbers in these screenshots are made up.)

## Install

In Claude Code, type:

```
/plugin install sideglance --marketplace hnandwana/sideglance
```

Then type `/reload-plugins` in any chat that was already open.

If Claude Code warns that the plugin "may approve or rewrite" tool calls, that is because
it can't check this kind of plugin automatically. Sideglance passes every call on unchanged.
[SECURITY.md](SECURITY.md) lists everything it runs and stores.

Built and tested on macOS with Claude Code 2.1.358. I haven't tried Windows or Linux yet;
if you do, please open an issue and say how it went.

## Where the panel appears

**Beside the chat**, as above, if Claude Code is in fullscreen mode and the window is at
least 144 columns wide. To turn fullscreen mode on, type `/tui fullscreen`.

**Above the message box** otherwise:

![The panel in a smaller window, in a box above the message box](docs/small-window.png)

There the usage limits take one line at the top. Scroll for the context and changed files.

If it doesn't open by itself, type `/sideglance`. Once you have done that, it fits beside the
chat from 110 columns.

## Reading the panel

<img src="docs/panel.png" width="340" alt="The panel on its own">

**Agents** lists your chats by project. `this chat` is the one in this terminal. A working
chat also shows what it is doing.

| Status | Meaning |
|---|---|
| `working` | Busy |
| `needs you` | Waiting for a permission or an answer |
| `replied` | Finished its reply; your turn |
| `finished` | A background task is done |
| `failed`, `stopped` | A background task ended early |

**Usage** is for your whole account. "may run out in 1h 45m" is an estimate: it appears when,
at your pace so far, you would hit the limit before it resets.

**The chat marked `›`** is the selected one. Below it are its context and the files changed
in its project since the last commit: `+` new, `~` edited, `-` deleted, `>` renamed.

To select another chat, click it (fullscreen mode only) or use the keyboard:

| Key | |
|---|---|
| `Ctrl+X`, then `Tab` | Go to the panel |
| `↑` `↓` | Move between chats, then scroll |
| `Enter` | Select |
| `Esc` | Back to the message box |

## Alerts

When another chat starts waiting for you, a message appears and a short sound plays (the
sound is macOS only). With several terminals open, only one of them alerts you.

![A message saying "Write tests needs you" next to the panel](docs/alert.png)

## Settings

Type `/config` and look for these:

| Setting | Default | |
|---|---|---|
| Alerts | on | The message |
| Alert sound | on | The sound. It also plays when this chat needs you |
| Refresh every | 5 seconds | Any number from 3 to 60 |

You can also set the refresh speed while installing, from your shell:

```
claude plugin install sideglance --marketplace hnandwana/sideglance --config refreshSeconds=10
```

## How much it uses

Measured on one Mac with Claude Code idle and one small project:

| Refresh every | CPU, of one core | Memory |
|---|---|---|
| No panel | about 0.1% | about 190 MB |
| 3 seconds | about 3% | about 220 MB |
| 5 seconds | about 2% | about 220 MB |
| 7 seconds | under 2% | about 220 MB |

Each terminal with the panel showing does its own checks. A hidden panel does none, so it
doesn't alert you either. If Git is slow in a large project, the panel checks it less often.

## Things that may look odd

Two chats in the same folder show the same files, because Git tracks the folder and not the
chat. Start a chat with `claude -w name` to give it its own copy. The list covers everything
since the last commit, so files you changed yourself are in it too. If there are no files at
all, the project isn't in Git.

Usage limits appear after the chat's first reply, and only on plans that have them. Context
says "not known yet" until the chat has replied at least once since you installed Sideglance.

There is no progress bar for a task. Claude doesn't know how far along it is, so any number
would be a guess.

## Update or remove

To update, run both of these in your shell, then restart Claude Code:

```
claude plugin marketplace update sideglance
claude plugin update sideglance@sideglance
```

To turn it off, or remove it:

```
claude plugin disable sideglance
claude plugin uninstall sideglance
```

## Working on it

```
claude --plugin-dir .
claude plugin validate .
claude plugin test .
```

`hooks/register.tsx` draws the panel and runs the commands, `hooks/logic.ts` turns their
output into data, and `tests/` covers both. [CHANGELOG.md](CHANGELOG.md) has the history.

## License

[MIT](LICENSE), Harsh Nandwana. This is an unofficial project, not made or endorsed by Anthropic.
