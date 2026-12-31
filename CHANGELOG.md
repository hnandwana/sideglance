# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com), and versions follow
[Semantic Versioning](https://semver.org).

## 1.2.0 - 2026-12-31

### Changed
- Above the message box, the usage limits are one line at the top, so they show without scrolling

## 1.1.0 - 2026-12-31

### Added
- "Refresh every" takes any number from 3 to 60 seconds, and can be set as you install

### Changed
- Refreshes every 5 seconds by default instead of 3, to use less CPU. A speed you chose before is kept

## 1.0.0 - 2026-12-30
First release.

### Added
- Every Claude Code chat in one panel, grouped by project, with its status
- The latest action of each working chat
- A message when another chat needs you, and a short sound when any chat does (macOS), each with a setting
- 5-hour and weekly usage limits, with a warning when one may run out before it resets
- The selected chat's context, and the changed files in its project with lines added and removed
- Mouse and arrow keys, and `/sideglance` to open the panel
- A setting for how often the panel refreshes
