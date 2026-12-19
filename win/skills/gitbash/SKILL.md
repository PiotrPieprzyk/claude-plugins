---
name: gitbash
description: Set up Git Bash inside Windows Terminal on Windows — installs Git for Windows with winget if bash.exe is missing, adds or updates a "Git Bash" Windows Terminal profile (icon, starting directory), makes it the default and binds Ctrl+C to copy (still interrupts with no selection) and Ctrl+V to paste. Use when the user runs /win:gitbash, asks to install or set up Git Bash, to use Git Bash in Windows Terminal, or complains that Ctrl+C / Ctrl+V copy and paste don't work in Git Bash (mintty).
argument-hint: "install [--dir <starting directory>] [--no-default] [--no-keys] | status"
---

# Git Bash in Windows Terminal

Run the bundled PowerShell script. It works from any shell, because it is started through `powershell.exe`:

```bash
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${CLAUDE_PLUGIN_ROOT}/scripts/gitbash.ps1" <command> [options]
```

Map `$ARGUMENTS` to the script:

| Argument | Script |
|---|---|
| `install` | `install` |
| `status` or nothing | `status` |
| `--dir <path>` | `-Dir "<path>"` (starting directory; `%USERPROFILE%` by default) |
| `--no-default` | `-NoDefault` (don't make Git Bash the default profile) |
| `--no-keys` | `-NoKeys` (leave Ctrl+C / Ctrl+V bindings alone) |

- Use a Bash timeout of 600000 ms for `install`: when Git for Windows or Windows Terminal is missing it installs them with winget, and Windows may show an administrator (UAC) prompt the user has to accept.
- Prefer a starting directory with environment variables (`%USERPROFILE%\Code`) over a full path with the user's name in it. If the user names a folder under their home, convert it that way.
- `install` is safe to rerun: it changes only what differs, and before writing it saves the previous `settings.json` as `settings.json.bak` next to it. An existing Git Bash profile keeps its guid and name. Comments in `settings.json` are not kept when it is rewritten (the `.bak` still has them).
- With no arguments, run `status` and offer `install` if something is missing.

Report what the script changed in a few lines (or that everything was already set up), and tell the user to open or restart Windows Terminal. Mention that Ctrl+C copies only when text is selected and otherwise stops the running command. If winget failed, show its error and say what to install by hand (Git for Windows from https://git-scm.com/download/win).
