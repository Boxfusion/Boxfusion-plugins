---
name: navigation
description: >
  Personal navigation rules, modelled on a network security group: each rule has a name, site, login
  username, password, role and landing page, so the user can open any page as any role quickly. Use when
  the user says "/navigation", "navigate to <rule>", "open a page as a role", "log in as <role> on <site>",
  "go to <page> as lvl3", "use my saved login", "add a navigation rule", or asks which rules exist.
  Passwords are kept in a local vault file and typed in by the user; Claude never reads or prints them.
---

# Navigation skill (global): rules, like an Azure network security group (NSG)

Vault: a local `*.local.json` file in `~/.claude/navigation/` (schema 2, created empty on first use, never uploaded or committed). It sits outside
any repo and outside the plugin install folder, so it is never staged by `git add .` and survives plugin updates. A vault left in this skill's
folder by an earlier version is still found (its `.gitignore` keeps it out of git). Set `NAVIGATION_VAULT` to a full path to keep it somewhere else.
`<skill dir>` below is this skill's base directory, shown when the skill loads.

```
rules:       APPROVED rules, the only ones that may be used
candidates:  seen before but NOT approved until the user promotes one to a rule
```

## A rule (one row = one way into one page)

| Field | Meaning |
|---|---|
| name (the key) | rule name, unique, e.g. `my-project-local-lvl3` |
| site | origin, e.g. `http://localhost:3000`. The browser host must match exactly |
| username | login user name |
| password | filled in by the user by hand; Claude never reads it |
| role | the role this user has (DDG, M&E, Administrator ...), so rules are findable by role |
| page | path (or full URL) opened after login, e.g. `/dynamic/Boxfusion.Module/report-details` |
| loginUrl, loginSteps, successCheck | how to sign in and how to know it worked |
| accessMode | `read-only` (default) or `read-write` |
| scope | optional `project/environment` (matches the script vault), e.g. `my-project/local` |
| priority | lower number is tried first when several rules match the same request (default 100) |

Several rules can share a site: one per role and landing page. "Navigate as lvl3 to the report" resolves to the
matching `role` + `page`; if two rules match, take the lowest priority number and say which one was used.

## Hard rules

1. **Act only on instruction.** Listing, adding or reading never opens a browser. Navigate or log in only when the
   user says so in the current message.
2. **Never read the password.** Do not `Read`, `cat`, `grep` or print the vault. List it only with the masked
   reader. Never put a password in chat, a command line, a URL, a script, a log, memory, a commit, a work item,
   the dictionary page or any outside service.
3. **Approved rules only**, on the exact `site` host. If the page host differs, stop and ask. Never try one
   rule's password on another site.
4. **Respect `accessMode`.**
5. **One failed login = stop and report.** No retries or variations (lockout risk).
6. **Vault edits need the user's say-so** (new rule, promote a candidate, change mode). Claude may write every field
   except `password`; the user fills passwords in by hand. Use Edit on non-password lines only.
7. **Exception to rule 2:** when the user explicitly tells Claude, in the current message, to store a password for a
   named rule (and gives the value), Claude may write it with
   `printf '%s\n' '<value>' | python .../nav_rules.py set-password <name> --stdin`. Never echo it back, never put it
   in any other file, URL, work item or memory, and only for the rule named. Without that explicit instruction rule 2
   and the user-only `set-password` apply.

## Masked reader (safe to run)

```
python "<skill dir>/scripts/masked_list.py" [scope-prefix]
```

Rules are listed by priority, then candidates, passwords shown as `***set***` / `***empty***`.

## Maintaining rules (chat-driven)

```
python "<skill dir>/scripts/nav_rules.py" add-rule <name> --site URL --user U --role R --page P [--scope project/env] [--mode read-write]
python .../nav_rules.py edit-rule <name> [same options]      python .../nav_rules.py promote <candidate> [options]
python .../nav_rules.py remove-rule <name> [--yes]           # preview unless --yes
python .../nav_rules.py set-password <name>                  # THE USER runs this in their own terminal
python .../nav_rules.py list                                 # masked
```

The user says "add a navigation rule for lvl3 on my-project local, page X"; Claude runs `add-rule` (password empty) and
then tells the user the one line to run for the password. Claude never runs `set-password`, never asks for the
password in chat, and runs `remove-rule --yes` only after the user confirms. Each write keeps
a `.previous` copy beside the vault (local only). After changes, rebuild the dictionary page with
`python "<project-dictionary skill dir>/scripts/build_dictionary.py" build`.

## Read-only mode

Allowed: navigate, follow menu links, tabs, expand rows, paginate, search/filter, open records in view mode,
snapshot, screenshot, read network responses the page makes itself, and the login submit.
Not allowed: Save, Submit, Create, Add, Edit-then-save, Delete, Publish, Import, Approve, Send, Upload, status
changes, any other form submit, any fetch/evaluate/run_code doing POST/PUT/PATCH/DELETE, changing settings or the
account password. If a screen opens in edit mode, look only and Cancel/Close. If the user asks for a write on a
read-only rule, refuse and say the mode must be changed first.

## Procedure: log in / navigate (only when told)

1. Run the masked reader; find the rule by name, or by role + page for a request like "as lvl3 to the report".
   Only in `candidates` -> say it is not approved and ask to promote. Missing -> ask. `password` shows
   `***empty***` -> tell the user to fill it in, stop.
2. Use Playwright MCP (`mcp__playwright__browser_*`, load via ToolSearch `select:` if deferred).
   `browser_navigate` to `loginUrl`, `browser_snapshot`.
3. Type the username with `browser_type` (`slowly: true`). Enter the password WITHOUT it passing through chat: use
   `browser_run_code_unsafe` with code that reads the vault with `fs` inside the Playwright process and fills the
   Password textbox, e.g. `const p = JSON.parse(require('fs').readFileSync('<vault path>','utf8')).rules['<name>'].password; await page.getByRole('textbox',{name:'Password'}).pressSequentially(p);`
   Return nothing from the code. (`require`, dynamic `import` and `process` are unavailable in `browser_run_code_unsafe`,
   so this cannot work. Fallback: only when the user has explicitly given the password for that rule in the current
   message, type it with `browser_type`; otherwise stop and tell the user.)
4. Click Sign In (Enter often does not submit). Check `successCheck`. Report only: logged in yes/no and current URL.
5. Open the rule's `page`. Reads only unless `accessMode` is `read-write`; prefer `browser_snapshot` over
   screenshots. Close the browser when done.

## Dictionary link

`project-dictionary` shows every rule on its Navigation tab (name, site, username, role, page, scope) using a
whitelist that excludes the password. Opening a rule there only opens the site and page in the browser; the
sign-in itself is done here, in chat, by the procedure above.

## Notes

- A hash cannot be used to log in (the site needs the real password), so passwords are plaintext in the file but
  kept out of Claude's context by the rules above. Never copy the vault into a repo, wiki, Docs/Artifact page or any
  published/synced skill.

