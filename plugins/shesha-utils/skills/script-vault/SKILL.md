---
name: script-vault
description: >
  Manages the user's script vault, laid out like the Azure management plane: account (the vault) >
  project (subscription) > environment (resource group: local, dev, qa, prod) > script. Use when the
  user types /script-vault, says "show my scripts", "save this command", "add a script for qa", or
  asks to list, move, remove, describe or run a saved script, add an environment or project, or
  register the dictrun:// click-to-run handler. Feeds the Scripts and Environments tabs of the
  project dictionary.
---

# Script vault

Root: `~/.claude/script-vault/` (the account). Manager: `scripts/vault.py` (Python 3, no packages).

```
<project>/<environment>/env.json       url, notes, vars (non-secret values only)
<project>/<environment>/scripts.json   description, tags, risk, runner per script
<project>/<environment>/<file>         the script, copied in on add-script
index.json                             generated catalogue (no script bodies); the dictionary reads this
```

## Commands (run from this skill's `scripts/` folder)

```
python vault.py add-env <project> <env> [--url U] [--notes N] [--var NAME=value ...]
python vault.py add-script <project> <env> <name> --file PATH --desc "..." --tags a,b --risk read-only|modifies|destructive
python vault.py list [project [env]]
python vault.py move-script <project> <env> <name> --to-env E [--to-project P]
python vault.py remove-script <project> <env> <name>
python vault.py run <project> <env> <name> [--inline]     # new console window; --inline waits here
python vault.py export-index
powershell -File register_protocol.ps1 [-Remove]            # one-time: dictrun:// links, current user only
```

After any change, rebuild the dictionary page: `python ../../project-dictionary/scripts/build_dictionary.py build`.

More commands:

```
python vault.py edit-script <project> <env> <name> [--desc D] [--tags a,b] [--risk R] [--file PATH]
python vault.py remove-env <project> <env> [--yes]      # without --yes: preview only
python vault.py remove-project <project> [--yes]        # removed items go to ~/.claude/script-vault/.trash
```

## How the user talks to it (chat-driven; no flags to remember)

- "Add a script ... for my-project qa" -> project and environment come from what the user said.
- "Add a script, not tied to a project" -> use project `general`, environment `shared`. Shared scripts show under
  every project's Scripts tab in the dictionary.
- Ask only for what is missing: name, one-line description, risk, and the file (or write it from the description).
  Tell the user what the command will do, run `add-script`, then rebuild the dictionary page.
- "Change / rename-by-description / replace the file of X" -> `edit-script`. "Move X to qa" -> `move-script`.
- "Remove X" -> `remove-script`. **This deletes the script and its copied file for good** (no `.trash`), so confirm in chat first.
  Removing a whole environment or project: run the preview first, show what would go, and only run with `--yes` after the
  user confirms in chat. Those two move to `.trash` and can be restored by hand.

`--autorun` (on `add-script`, or `edit-script --autorun yes|no`) marks a harmless script so a click in the dictionary runs it without
the confirm box. Use it only for upkeep such as the dictionary refresh; never for anything that deletes or resets.

## Rules

1. **Risk is mandatory and honest.** `read-only` (reads, opens, lists), `modifies` (changes local state, containers,
   files), `destructive` (deletes data or resets environments). The dictrun handler shows it in a confirm box.
2. **Add a script only when the user says so**, and say what it does in `--desc` in one line. Copy, do not link: the
   vault holds its own copy so a moved repo cannot change what a button runs.
3. **No secrets.** `vars` are exported to the script's environment and shown in the dictionary page. Credentials belong
   in the `navigation` skill vault (user-filled, never read by Claude).
4. **Running:** from chat, run only when told in that message. The `dictrun://run/<project>/<env>/<script>` link carries
   names only; the handler validates them, looks them up in `index.json`, confirms, then calls `vault.py run`. Anything
   not registered is refused. Never add a way to pass a command line through the link.
5. A script must be re-runnable (safe to run twice) and say what it did on screen.

## First run

The vault starts empty. The first `add-env` or `add-script` creates `~/.claude/script-vault/` and its `index.json`; nothing is pre-loaded.

## Finish notification

Scripts started from a dictionary link (`dictrun://`) now show a Windows notification when they end: `vault.py run ... --notify` waits for the script, then runs `scripts/notify.ps1` (toast, balloon-tip fallback) with the outcome and run time. PowerShell scripts keep their window open and report their exit code through a temp marker file; `exit N` gives N, a throw gives 1. Run from a terminal without `--notify` it behaves as before.
