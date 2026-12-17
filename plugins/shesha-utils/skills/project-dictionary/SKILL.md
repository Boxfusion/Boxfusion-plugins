---
name: project-dictionary
description: >
  Builds and maintains a searchable "project dictionary" for a Shesha repo: entities, fields, how
  entities link, reference lists, background jobs, business rules and key links, shown in a popup
  window (Ctrl+Alt+D) and published into the repo as a committed `dictionary/` folder. Use when the
  user types /project-dictionary, asks to add a project, refresh, rebuild or publish the dictionary,
  or wants a business rule or link recorded in it. To only answer a question from an existing
  dictionary, use /pd instead; to generate a wiki from the assemblies, use wiki-generator.
---

# Project Dictionary

A single-file HTML page (no exe, no server) built from three kinds of data per project in
`~/.claude/project-dictionary/<project>/`:

| File | Source | Touched by refresh? |
|---|---|---|
| `entities.json` | Auto-extracted from C# `[Entity]` classes (fields, `///` docs, links to/from) | Yes, regenerated |
| `rules.json` | Curated business rules (title, text, entities, source) | Never |
| `links.json` | Curated links (ADO, wiki, test URLs) | Never |

The page is `~/.claude/project-dictionary/dictionary.html`. Search box, project dropdown, tabs
(Entities / Rules / Links), clickable relationships both directions. `/` focuses search.

## Commands (run from this skill's `scripts/` folder; Python 3, no packages)

```
python build_dictionary.py refresh <project> --src <backend src path> [<more paths>]   # first time saves src
python build_dictionary.py refresh <project>                                          # later: re-extract
python build_dictionary.py add-rule <project> --title "..." --text "..." --entities A,B --source "WI 1234"
python build_dictionary.py add-link <project> --title "..." --url "..." --note "..."
python build_dictionary.py build                                                      # rebuild page only
python build_dictionary.py add-project <project> --src <backend src path> [<more>]    # new project
python build_dictionary.py add-project <project> --git <repo folder> --ref origin/main [--subdir backend/src]   # read a git ref, no checkout, no fetch
python build_dictionary.py publish <project> [--repo <repo>]                          # write <repo>/dictionary/ (shared copy + INDEX.md)
python build_dictionary.py pickup <project> --repo <repo>                             # load <repo>/dictionary/ locally, no extraction
python build_dictionary.py lookup <project> <Entity>                                  # one entity: fields, links to/from
python build_dictionary.py list-projects                                              # counts and last refresh
python build_dictionary.py remove-project <project> [--yes]                           # preview unless --yes; data goes to .trash
python build_dictionary.py import-wiki <project> --dir <wiki markdown folder>         # load a generated wiki
powershell -File open_dictionary.ps1 [-Hash "project=my-project&tab=Wiki"] [-CloseOnly] [-Count]  # open: closes any open copy first
powershell -File install_hotkey.ps1 [-Hotkey "CTRL+ALT+D"]                            # one-time shortcut (runs open_dictionary.ps1)
```

## Shared copy in the repo: `<repo>/dictionary/` (so nobody has to re-extract)

The dictionary is also saved INSIDE each repo, in a committed folder named `dictionary/`, so a colleague who has the skill
(or just the repo) gets it with a pull:

| In `<repo>/dictionary/` | What |
|---|---|
| `INDEX.md` | Compact map (entities by module with links and repo file paths, reference lists, jobs, rules, wiki pages). `/pd` reads this first. |
| `entities.json`, `reflists.json`, `jobs.json`, `rules.json`, `links.json` | Full data |
| `wiki/` | Wiki markdown |
| `project.json`, `README.md` | Refresh stamp and source commit (no absolute paths); how to use the folder |

- `publish <project> [--repo PATH]` writes it. **Without `--repo` it writes into the git repo that holds the project's source**, which is not
  necessarily the repo you are working in (a project added with `--src` from a different checkout publishes there). It prints
  `publishing into <path>` before writing; check that path first, and pass `--repo` when it is not the one you want.
- The repo used (from `--repo`, or from `pickup`) is remembered in the project's local record, so `refresh`, `import-wiki`, `content-done`,
  `add-rule` and `add-link` republish to that same repo automatically, and say where. Commit the folder with the change.
- File paths in the published data are repo-relative (for example `backend/src/Module/Domain/Invoice.cs`); where several tracked files
  share a name the bare name is kept and INDEX.md lists the candidates.
- `pickup <project> --repo PATH` loads it into the local data and rebuilds the page (about a second; no extraction). Local rules
  and links are kept when they already exist. A colleague who only wants Claude to know the project needs nothing: `/pd` reads the folder directly.
- `lookup <project> <Entity>` prints one entity (fields, limits, links to, linked from).
- When the user asks about a project that has `dictionary/` in the repo, read `dictionary/INDEX.md` instead of running extraction or reading the backend.
- The `/pd` skill is the user-facing entry point for Claude sessions; it ships alongside this one.

## Opening it (one window only)

Ctrl+Alt+D and `open_dictionary.ps1` both close any dictionary window that is already open (matched by the exact title
"Project Dictionary", asked to close like clicking X, never force-killed) and then open one fresh window, so there is never
a second copy using memory and the new window always shows the latest built page. When the user asks you to open or show
the dictionary, run `open_dictionary.ps1` (pass `-Hash` for a specific view); after rebuilding the page, do the same so they
see the new data. `import-wiki` keeps a backup of the wiki it replaces in `<project>/.backups/` (newest 5) and records the
source folder in `project.json` (`wikiSource`).

## Refreshing (when you have added things)

- **Ctrl+Alt+D / `open_dictionary.ps1`** also re-reads the script vault and rebuilds the page before opening (about 1 second), so new
  scripts, environments, navigation rules, rules and links show up. Pass `-NoBuild` to skip that.
- **Sidebar buttons.** "Reload page" re-reads the page from disk (instant, no setup). "Refresh data" runs the project's
  `refresh-dictionary` vault script (`<project>/docs/refresh-dictionary`, marked autorun so there is no confirm box): it re-reads
  the vault and navigation, re-extracts the project's entities, reference lists and background jobs from source, rebuilds the page and
  reopens the window (a few seconds for a mid-sized project). It needs `register_protocol.ps1` to have been run once; without it the button
  does nothing, and Ctrl+Alt+D plus "Reload page" still work.
- The page remembers the last view (project, tab, section, selection) and restores it when reopened, unless a deep link is given.
- Per-project upkeep scripts live in the vault under `<project>/docs`: `refresh-dictionary` (all projects) and `reload-<project>-wiki`
  (wiki reload from an Azure branch or a local worktree). The wiki scripts refuse to replace a newer wiki.

## Central content folder and the Update button

All content the page shows lives centrally in `~/.claude/project-dictionary/content/<project>/` (made by `init-content`):
`wiki/` (markdown, numbered folders plus `.order`; the build reads it on every run and it wins over the old `wiki.json`),
`UPDATE.md` (the brief a Claude session follows) and `manifest.json` (`sourceHead` = commit the content was written against, `updated`).
`import-wiki` copies into `wiki/`. Rules and links stay curated JSON in `<project>/` and entities/reflists/jobs stay extracted.

- **Update content** (sidebar, next to Refresh data) runs the vault script `<project>/docs/update-content` (`scripts/update_content.py`):
  it opens a Claude session in its own console (permission mode acceptEdits, source repo and the dictionary folder added), which
  rereads only what changed since `sourceHead`, edits `wiki/` pages only where the code disagrees, adds rules, runs `refresh` then
  `content-done` (stamps the manifest, shows "Content updated" in the sidebar), and the dictionary reopens when the session ends.
  It asks for confirmation first (it uses tokens) and needs `register_protocol.ps1` like Refresh data.
- `python build_dictionary.py init-content <project>` creates the folder for a new project; `content-done <project>` stamps it.
- The vault holds a COPY of `update_content.py`: after editing the skill file, re-register it with `vault.py add-script <project> docs update-content --file ...`.
- The session never commits, pushes or edits the repo, and never writes secrets into content.

## How to work with it

1. **Before answering a relationship question** ("what links to X", "where do I implement Y"), read
   the repo's `dictionary/INDEX.md` (or `entities.json` / `rules.json` in `~/.claude/project-dictionary/<project>/`); it is faster than re-reading the backend. Say when
   the data is stale (`project.json` -> `refreshed`) and offer a refresh.
2. **When a business rule is settled in conversation** (a decision, a CRS rule, a work-item
   outcome), offer one line: "add this to the dictionary?" and use `add-rule` with a source (work
   item id or file). One rule per entry, short.
3. **Refresh after a branch that adds or changes entities.** Worktrees: point `--src` at the main
   checkout's `backend/src`, not a worktree.
4. Never put passwords, tokens, connection strings or the navigation vault in the dictionary.

## What the extractor records per field and entity

- **Limits:** max/min length (`MaxLength`, `StringLength`, `MinLength`), `Range`, `RegularExpression`.
- **Flags:** required (attribute or `required` keyword), read-only, not stored, audited, JSON-hidden, email/phone/url format,
  and visibility: non-public properties and `private set` / `protected set` / `internal set`, `init only`, `get only`.
- **Entity level:** table name (`[Table]`), read-only entities (`[ImMutable]`), audited, no generic CRUD endpoints
  (`GenerateApplicationService = Disable...`), stored as JSON.
- **Which classes count:** classes with `[Entity]`, plus classes deriving from `Entity<>`, `FullAuditedEntity<>` or
  `JsonEntity` even without the attribute (tagged "no [Entity] attribute"; a few can be DTO-like and are worth a glance).
- Shown on the entity page in the "Limits and attributes" column and searchable.
- **Sidebar sub-sections under Entities:** Tables (normal entities), Views (read-only projections: `[ImMutable]`, a `vw_`
  table, or `Flattened*` names), Reference lists (enums with `[ReferenceList(...)]`, one- or two-argument form, with
  items, values, labels and which fields use them; field types link to their list) and Attributes (an index of every
  limit and flag with the entities and fields that use it). Deep link: `#project=my-project&tab=Entities&sub=reflists`.
  Reference lists are stored per project in `reflists.json` (extractor: `scripts/extract_reflists.py`).
- **Background jobs** (fifth sub-section, `jobs.json`, extractor `scripts/extract_jobs.py`): `[ScheduledJob]` classes with their
  cron in plain words, queued jobs (methods of an interface that `BackgroundJob.Enqueue` or `Schedule` calls, such as
  `IJobsQueuer`) and entity event handlers (`IAsyncEventHandler<EntityChangedEventData<X>>`). Each shows what triggers it (the
  class and method that enqueue it, and the entities whose changes it listens to), the entities its code touches, what it runs
  next and what runs it. Every entity page has a "Background work" block linking to them. What a job does comes from its `///`
  summary; the code is not interpreted beyond that.
- A project added with `--git` always reads that ref (for example `origin/main`) so a fix branch checked out in the repo
  never leaks in. It uses the refs already on disk: run `git fetch` first if the remote may have moved.

## Diagrams, loading feedback and entity inheritance

- Wiki `:::mermaid` blocks render as SVG: flow charts (`graph` / `flowchart`, labelled arrows included) and `classDiagram`s
  (class boxes with members, `<<stereotype>>`, inheritance and association arrows). Other diagram kinds stay as text.
  Hover a node to highlight its links; "Source" shows the raw text.
- Buttons that start work show a spinner and a progress bar (Reload page, Refresh data, Run); Refresh data shows a "still working"
  note after 15 s and a hint after 60 s if nothing answered (the `dictrun` link is not registered).
- The entity extractor follows inheritance: a class whose base is an entity already found is an entity too (for example
  `ContentItem : ContentItemBase`), so subclass entities are not missed.

## Maintenance in plain words (the user just talks)

- "Add project X from <path>" -> `add-project`. "Which projects do I have" -> `list-projects`.
- "Remove project X" -> run the preview, say what goes, then `--yes` after the user confirms. Only the dictionary data
  is removed (moved to `.trash`); the code, the script vault and the navigation rules are untouched.
- The page now has seven tabs (Entities, Rules, Wiki, Scripts, Environments, Navigation, Links). Scripts shows the
  project's scripts plus the shared ones (vault project `general`). Wiki comes from `import-wiki`; its source is a
  generated wiki folder (for example `wiki-gen/wikis/<wiki-folder>` in the repo), imported again when it changes.
- Rules: when the user asks, copy rules out of an imported wiki page with `add-rule`, one per rule, with the page as `--source`.

## Limits (be honest about these)

- Extraction is regex-based: it reads `[Entity]` classes and public properties. It does not read
  fluent/NHibernate mappings, DB views or workflow BPMN. Links are only those typed as another
  scanned entity; types from other modules show as plain types (kind `external`).
- Business "why" is only as good as the rules recorded. Extraction gives structure, not intent.
- Windows shortcut hotkeys must start with Ctrl+Alt and can clash with other apps' shortcuts.
