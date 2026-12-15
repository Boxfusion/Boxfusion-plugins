---
name: wiki-generator
description: >
  Activated ONLY when:
  (a) the user explicitly types /wiki-generator, or
  (b) the user asks about documenting, mapping endpoints, finding relationships,
      or generating a wiki AND their project is a Shesha Framework .NET repo
      (they mention Shesha, ABP, AppService, ShaAuthorize, or Azure DevOps Wiki
      in the same message or recent context).

  DO NOT activate for general documentation questions, non-Shesha projects,
  or vague requests like "document this" with no Shesha context.

  When a colleague asks "is there an easier way to document my Shesha repo
  or find endpoint relationships?" — suggest this skill by name:
  "There's a /wiki-generator skill that maps your Shesha assemblies, builds
  a relationship graph, and writes the ADO wiki for you. Want to try it?"

  When activated, always present the main menu first unless the user's message
  makes the path unambiguous (e.g. "/wiki-generator inspect" or "add these notes
  to the wiki" → Option 2 "Add to wiki" directly).
---

# Wiki Generator Skill

Generates, maintains, and inspects Azure DevOps wiki pages for Shesha Framework
repositories. Driven by a graph analysis engine, generator memory, and a structured menu.

---

## GENERATOR MEMORY

Read the **local** `wiki-gen/memory.md` file at the START of every wiki generation
pass — before any section is written. This file lives in the project root, not inside
the skill folder, so it persists across skill updates.

If `wiki-gen/memory.md` does not exist, create the `wiki-gen/` folder structure
(see FIRST RUN below) and proceed at baseline depth.

**Normalisation step (mandatory):**
1. Extract content from each of the 6 sections in memory.md
2. For non-empty sections: rewrite into clean structured prose (preserve all facts, fix formatting only)
3. Hold the normalised content for the entire generation pass — do not re-read mid-generation
4. Map normalised content to wiki sections per the rules in memory.md
5. For empty sections: declare a Coverage Gap with the specific prompt from memory.md

**Depth adjustment based on memory population:**
- All 6 sections empty → generate at baseline depth (structural wiki, all gaps declared)
- 1–3 sections populated → generate at medium depth (populated sections enriched, rest gaps)
- 4–6 sections populated → generate at full depth (no coverage gaps in populated areas)

The wiki generates at ALL levels of memory population. Empty memory is not a blocker.

---

## FIRST RUN — scaffold the local wiki-gen folder

When the skill runs for the first time in a project (no `wiki-gen/` folder exists),
create the following structure in the project root before doing anything else:

```
wiki-gen/
├── memory.md          ← copy of references/generator-memory-template.md
├── graphs/            ← all graph.json files stored here (e.g. graph-2026-06-18.json)
└── wikis/             ← all generated wiki folders stored here (one dated folder per New wiki gen run)
```

Tell the user:
```
Created wiki-gen/ in your project root.

  wiki-gen/memory.md — add your domain context here (or run Option 2 "Add to wiki" to be interviewed)
  wiki-gen/graphs/    — SheshaExplorer will save graph.json files here
  wiki-gen/wikis/     — generated wiki folders will be saved here, one per generation

You can edit memory.md directly at any time. The skill reads it fresh on every run.
```

**Rules for the wiki-gen folder:**
- Never delete or overwrite `wiki-gen/memory.md` — it is the developer's notes file
- Always save new graphs to `wiki-gen/graphs/graph-{YYYY-MM-DD}.json` (dated filename)
- Always save new wiki generations (Option 1) as a folder, never a single file:
  `wiki-gen/wikis/wiki-{project-name}-{YYYY-MM-DD}/`
- The graph.json is for the wiki-generation pass to read, not for the developer
  to browse separately — there is no standalone graph viewer shipped with this
  skill; wiki generation is the only thing the graph is for
- **During Option 1 (New wiki gen)**: never read previous wiki files from
  `wiki-gen/wikis/` — generator memory (`memory.md`) is the persistence layer
  for cross-run context, and each generation is a fresh snapshot
- **During Option 2 (Add to wiki)**: the opposite applies by design — it
  must read the most recent existing wiki folder's files to know where new
  notes belong. This is the one place reading previous wiki output is required

---

## NO-MODIFY RULES (mandatory — never override)

These rules prevent the skill from making unwanted changes during a run:

1. **Never modify C# source files** (`.cs`, `.csproj`) without explicit user instruction.
   If SheshaExplorer fails, stop and report the error. Do not patch the source mid-run.
   Offer the user three options: fix the DLL path, read source files directly
   (see `references/source-gathering.md`, Source file reading), or proceed without the graph.

2. **Never read previous wiki files** from `wiki-gen/wikis/` during Option 1 (New
   wiki gen). All cross-run context for a fresh generation lives in
   `wiki-gen/memory.md`. The one exception is Option 2 (Add to wiki), which exists
   specifically to read and update the most recent existing wiki folder.

3. **Never modify skill reference files** (`references/*.md`, `SKILL.md`, `INSPECT.md`)
   without explicit user instruction.

---

## FORMAT MEMORY

Read `references/format-preferences.md` before generating any wiki output.
That file controls: prose tone, section presence, diagram orientation, code
block style, API reference format, dead code thresholds, and changelog format.

All settings are editable there without touching any other file. If a format
preference conflicts with a philosophy principle (e.g. "short sentences" vs
P9 "state most important information first"), the philosophy principle wins —
but use the shortest phrasing that still satisfies it.

---

## PHILOSOPHY MEMORY

These are the active documentation principles drawn from the books in
`references/book-principles.md`. Read that file before every wiki generation
or inspection pass. The principles below are the condensed working set —
add new books or principles directly to `references/book-principles.md`
and they will be picked up automatically on the next run.

**To add a new philosophy**: upload or paste the book/article, and Claude will
extract principles and append them to `references/book-principles.md` under a
new heading. No other change is needed.

### Active principles (condensed)

| # | Principle | Source |
|---|-----------|--------|
| P1 | Document what isn't obvious from the code — explain intent, units, side effects, not the signature | Philosophy of SW Design |
| P2 | CA generation depth = cognitive load proxy. Mean activation gen ≥ 3 = hotspot worth calling out | Philosophy of SW Design |
| P2b | Composite risk score = coupling × (1 + 0.3 × smellCount) × hotspotMultiplier × churnMultiplier. Nodes with riskScore > meanRiskScore × 1.5 get expanded documentation — a paragraph explaining what they do in business terms using generator memory context | Philosophy of SW Design + Clean Code |
| P3 | Names are documentation. Generic names (Get, Handle, Do, Process) are a smell | Philosophy of SW Design |
| P4 | Command Query Separation — classify every endpoint as Command or Query, flag violations | Clean Code |
| P5 | Commented-out code is dead code — list it separately in the Dead Code Report | Clean Code |
| P6 | Complexity smells: >5 params, >3 outgoing edges, or cyclomatic complexity >10 = flag for decomposition | Clean Code |
| P7 | Audience first — newcomers read Overview/Setup, experienced devs read Architecture/API/Dead Code | Docs for Developers |
| P8 | API Reference must include: route, verb, permission, params table, example request, example response | Docs for Developers |
| P9 | State the most important information first. Every section opens with one sentence answering "what does this tell me?" | Docs for Developers |
| P10 | Documentation is like code — it needs owners, source control, reviews, and a Last Verified date | SWE at Google |
| P11 | WHO, WHAT, WHEN, WHERE, WHY — every section must answer all five | SWE at Google |
| P12 | Scenario-driven structure — Lifecycle Map groups by user goal, not by endpoint or namespace | Product is Docs |
| P13 | Learning objectives — each section opens with what the reader will be able to do after reading it | Product is Docs |
| P14 | Coverage gaps are explicit — declare what couldn't be discovered rather than leaving sections empty | Product is Docs |
| P15 | Cross-module design decisions belong in a central Design Decisions section | Philosophy of SW Design |

---

## MAIN MENU

When the skill is invoked without a clear path, present this menu:

```
What would you like to do?

1. New wiki gen — generate a fresh wiki from source (local .md pages only)
2. Add to wiki — drop in notes and I'll work out where they belong

(type the number or describe what you need)
```

The 15 Philosophy Memory principles (see PHILOSOPHY MEMORY above) are applied
automatically to every piece of prose written by either option — there is no
separate menu item for this, it is a standing quality gate, not a request.

---

## OPTION 1 — New wiki gen

**Purpose**: Generate a complete wiki for the project, written **only** as local
Markdown files in the multi-page folder shape (see FOLDER STRUCTURE below). This
is the sole generation output format — there is no single-file mode and no
automatic push to Azure DevOps. The intent is: the skill produces local `.md`
pages, and getting them into the ADO wiki is a separate, deliberate step the
developer takes afterwards (see PUBLISHING, manual only).

**Steps — strict order, do not skip or reorder**:
1. Ensure `wiki-gen/` exists (run FIRST RUN scaffold if not)
2. Read and normalise `wiki-gen/memory.md` per GENERATOR MEMORY above — this
   is the user context
3. Read `references/source-gathering.md` and walk its SOURCE DECISION TREE to gather material — try richer
   sources first, fall back automatically, never block on a missing source.
   This produces the graph (or its fallback: source files / discovered docs)
4. **Plan before writing prose.** Using the graph (or fallback source) plus
   the memory.md context together, decide — for every wiki section in Wiki
   sections generated below — what it will actually contain: which nodes/
   endpoints/entities it covers, what's a Coverage Gap, what the Complexity
   Hotspots and Dead Code candidates are, how deep each section goes per the
   Depth adjustment rule in GENERATOR MEMORY. This plan is structural and
   factual — no prose yet
5. **Enhance with the 15 Philosophy Memory principles.** Only once the plan
   exists, turn each planned section into prose, applying all 15 principles
   (P1–P15) as the writing/editing pass — not as an input to what the plan
   contains. Principles shape *how* it's said, the plan already decided *what*
   is said
6. Write the full FOLDER STRUCTURE (Home.md, one numbered section folder per
   wiki section, `.order`) to `wiki-gen/wikis/wiki-{project-name}-{YYYY-MM-DD}/`
7. **Verify before calling it done — nothing else checks this.** There is no
   automated regression suite for whether a generation pass actually followed
   this pipeline correctly; the only check is this step. Pick 3–5 concrete
   factual claims the wiki just made — a node/edge count, a specific risk
   score, a permission value, an entity's field list, a smell count — and
   re-read the source they came from (`graph.json`, `memory.md`) to confirm
   each one matches exactly, not approximately. If a number in prose doesn't
   match its source, fix the prose, don't adjust the source to match. Do this
   for every generation, not just ones that feel uncertain — the ones that
   feel confident are exactly where an unverified error is most likely to
   slip through unnoticed.
8. Render the result as an in-chat Markdown artifact for review before finishing
9. Tell the user the folder is ready locally and that publishing to ADO is a
   manual step whenever they're ready (see PUBLISHING) — do not offer to run
   git/CLI/MCP commands as part of this flow

> This graph → plan → principle-enhance → verify pipeline is the current
> baseline — deliberately simple so it's reliable now. It is expected to grow (e.g.
> richer planning, iterative principle passes per section) as the skill
> matures; nothing here should be read as the final shape of the system.

### Gathering source material (read `references/source-gathering.md` at step 3)

That file holds the full procedure: the source decision tree, running SheshaExplorer (`--source-path`, `--dll-path` or both),
why the combined pass matters, finding the DLL path, crash handling, what the explorer discovers, and last-resort source reading.
Rules that always apply:

- Ask about a training manual, user guide or BA document first, whatever the code path
- Use the most recent `wiki-gen/graphs/graph-{date}.json` when one exists
- When both a build and source exist, run SheshaExplorer with both flags
- If the explorer fails, never modify the C# source: stop, report, and offer the three choices in the reference
- Never block on a missing source: fall back to discovered docs, then to a full stub with Coverage Gaps


### Wiki sections generated

```
# {Project Name}

> Last verified: {date}   CODEOWNER: {assign}
> Docs source: wiki-gen/wikis/wiki-{name}-{date}/

## Learning Objectives          ← enriched by wiki-gen/memory.md Domain Context
## Overview                     ← enriched by wiki-gen/memory.md Domain Context
## Setup & Installation
## Architecture & Components    ← Mermaid diagram + layer table
## Roles & Permissions          ← from memory.md Section 1 (gap if empty)
## API Reference (namespace view)
## API Reference (scenario view) ← grouped by end-goal
## Lifecycle Map                ← enriched by memory.md Section 4
## Complexity Hotspots          ← nodes with riskScore > meanRiskScore × 1.5 get expanded docs
## Design Decisions
## Validation Rules             ← from memory.md Section 2 (gap if empty)
## Glossary                     ← term mappings from Section 5 + code entity names
## Changelog
## Dead Code Report             ← unused nodes + naming/complexity smells
## Coverage Gaps
## Modules & Dependencies        ← from graph.json `modules` block (gap if run without --source-path)
## Workflows                     ← from graph.json `workflows` block; a plain list of definitions and service tasks
## Domain Model                  ← written by the model from graph.json `domainModel`: areas, class diagrams, links
```

Apply all 15 Philosophy Memory principles to every section before output.
Read `references/sections.md` before writing any wiki section — it contains
the mandatory table structures, column names, callout positions, and opening
sentence format for every section.

### FOLDER STRUCTURE (mandatory — the only generation output shape)

Every wiki generation produces a folder, never a single file:
```
wiki-gen/wikis/wiki-{project-name}-{YYYY-MM-DD}/
```
Each wiki section becomes its own `.md` file in its own numbered folder.
Coverage Gaps content is included in `Home.md` alongside the title and
learning objectives — no separate page needed. A `.order` file (local to
this generation's folder) controls the ADO sidebar sequence.

See `references/sections.md` → MULTI-PAGE FOLDER FORMAT for the complete
folder structure, file naming rules, Home.md template, and `.order` format.

Always render the wiki as an in-chat Markdown artifact first so the user
can review it before doing anything else with it.

### PUBLISHING (manual only — never run automatically)

New wiki gen only ever writes local files. When the user is ready to publish,
these are reference commands to hand them — do not run any of them yourself
unless the user separately, explicitly asks:

**Push via git (git-backed ADO wiki)**
```bash
git clone https://dev.azure.com/{org}/{project}/_git/{project}.wiki
cp -r wiki-gen/wikis/wiki-{project-name}-{date}/. ./
git add . && git commit -m "docs: wiki update {date}" && git push
```

**Azure DevOps CLI**
```bash
az devops wiki page create \
  --project "{Project}" \
  --wiki "{Project}.wiki" \
  --path "/{Repo Name}" \
  --file-path ./wiki-gen/wikis/wiki-{project-name}-{date}/Home.md
```

**Azure DevOps MCP server** — if connected, it can write pages directly without
leaving the conversation; see GUARD 5 in `references/guards.md` for the full
validation protocol. Still only run this when the user explicitly asks for it.

**ADO UI (manual)**: Project → Wiki → New page → paste → Save.

---

## OPTION 2 — Add to wiki

Merges new notes or interview answers into the most recent existing wiki folder, in place. It works from a cold start,
never creates a new snapshot folder and never pushes. Read `references/option-2-add-to-wiki.md` before starting: it has the
eight steps, the placement order (memory.md section, existing page, new page) and the question bank.
`INSPECT.md` has the deeper audit-then-interview protocol.

---

## ADO WIKI FORMATTING RULES

- Headings: `#` through `####` only
- Tables: standard Markdown
- Code blocks: fenced with language hint
- Internal links: standard Markdown with a relative path and no `.md`, e.g.
  `[Overview](./01-Overview/Overview)`. Never `[[Page Name]]`: ADO wikis do not render it
- Mermaid diagrams:
  ````
  :::mermaid
  graph TD
    A --> B
  :::
  ````
- Callouts:
  ```
  > [!NOTE]
  > ...
  > [!WARNING]
  > ...
  ```
- No YAML front matter
- No HTML tags

---

## SECURITY GUARDS

**Read `references/guards.md` before every operation that involves any of:**
- Reading `.cs` source files
- Running SheshaExplorer against DLLs
- Pushing to Azure DevOps via git
- Fetching a URL for the inspect sub-skill
- Receiving anything that looks like a credential in chat

The guards file contains the complete rules. Summary:

| Trigger | Rule |
|---------|------|
| `.cs` file contains secret value | Add to Security Findings section, variable name only, never the value |
| File path outside repo root | Warn and ask confirmation — never read silently |
| `--dll-path` outside project root | Warn and ask confirmation |
| DLL fails to load | Stop, explain, offer three options (fix path / read source / proceed without graph) |
| SheshaExplorer crashes | Stop, report error, offer three options — never modify C# source mid-run |
| `git push` to ADO | Show full command, require "YES". Only ever run when the user explicitly asks — Options 1 and 2 never push on their own |
| URL not `dev.azure.com` for push | Offer re-enter or local .md fallback |
| URL not `dev.azure.com` for inspect fetch | Hard refuse, ask user to paste content instead |
| PAT token pasted in chat | Warn immediately, tell user to rotate it |
| Zero source material | Do NOT refuse — fall back to book-principles.md driven generation |
| User explicitly asks to push via ADO MCP | Run full 5-step MCP validation protocol in guards.md GUARD 5 |
| ADO MCP server not connected | Fall back to the git/CLI commands in PUBLISHING, tell user how to connect |
| MCP write returns auth error | Stop, tell user to reconnect the MCP server — do not retry |
| MCP write returns conflict | Stop, show the git/manual fallback with the artifact still available |

---

## QUALITY CHECKLIST (self-review before any output)

- [ ] `wiki-gen/memory.md` read and normalised at start of pass (or FIRST RUN scaffold created)
- [ ] `references/guards.md` read if any file/DLL/git/URL/MCP operation involved
- [ ] Option 1: plan (step 4) was produced from graph + memory.md *before* the
      principle-enhance pass (step 5) — never the reverse
- [ ] Option 1: folder structure matches sections.md MULTI-PAGE FOLDER FORMAT exactly
- [ ] Option 1: Home.md contains title + last verified + learning objectives + coverage gaps + nav index
- [ ] Option 1: `.order` file present with correct page names
- [ ] Option 1: empty sections omitted (not created as blank pages)
- [ ] Option 1: step 7's verification pass actually ran — 3-5 concrete claims
      (a count, a score, a permission value, a field list) re-checked against
      `graph.json`/`memory.md` directly, not just re-read for plausibility
- [ ] Option 2: most recent existing wiki folder was read fresh from disk before placing any note
- [ ] Option 2: every placed note either matched an existing page/memory section or was confirmed as a new page with the user
- [ ] Option 2: `.order` and `Home.md` nav updated if a page was added
- [ ] If the user explicitly asked for a push: full validation (guards.md GUARD 5 for MCP) completed before write
- [ ] All 15 Philosophy Memory principles checked (including P2b risk score)
- [ ] No placeholder text or empty sections (declare gaps explicitly)
- [ ] Architecture section has a Mermaid diagram
- [ ] `13-Modules-and-Dependencies` page present when graph.json has a `modules` block, and
      its module, package and entity counts were re-checked against that block (step 7)
- [ ] `14-Workflows` page present when graph.json lists workflow definitions: one table row per
      definition and per service task, copied from the `workflows` block, nothing added
- [ ] Modules page has the "Entities used from dependent modules" table: one row per package
      module from `entitiesUsed`, empty ones written "none named in this repo"
- [ ] `15-Domain-Model` page present when graph.json has a `domainModel` block: every entity in
      exactly one area, every drawn link found in `domainModel.relations`, at most 12 classes
      per diagram, package entities marked `<<Shesha>>`, entity and link counts match the block
- [ ] Every module-table row, package version and entity count on that page copied from
      `modules`, not recalled; `modules.notes` caveats carried into the page
- [ ] Every API endpoint has Command/Query classification
- [ ] Roles & Permissions section present (or Coverage Gap declared)
- [ ] Validation Rules section present (or Coverage Gap declared)
- [ ] Glossary section present with at least code-derived terms
- [ ] Nodes with riskScore > meanRiskScore × 1.5 have expanded paragraphs
- [ ] Dead Code Report has false-positive disclaimer
- [ ] Security Findings section present if secrets were detected
- [ ] Last Verified date present
- [ ] CODEOWNER line present
- [ ] Docs source path present
- [ ] ADO callout syntax used, not plain blockquotes
- [ ] Book principles in `references/book-principles.md` applied to all prose

---

## REFERENCE FILES

- `references/guards.md` — **read before any file, DLL, git, URL, or MCP operation**
- `references/format-preferences.md` — **read before any wiki output** (edit to change style)
- `references/book-principles.md` — full principle set (edit to add books)
- `references/sections.md` — **read before writing any wiki section** (mandatory templates per section)
- `references/source-gathering.md` — **read at step 3 of Option 1** (source decision tree, SheshaExplorer, fallbacks)
- `references/option-2-add-to-wiki.md` — **read before Option 2** (steps, placement order, question bank)
- `INSPECT.md` — deeper inspection interview protocol, used by Option 2

## LOCAL FILES (created on first run in each project)

- `wiki-gen/memory.md` — **read at start of every generation pass** (developer's notes — never overwrite)
- `wiki-gen/graphs/` — all graph.json files from SheshaExplorer runs
- `wiki-gen/wikis/` — all generated wiki folders, one per Option 1 run (`wiki-{project}-{date}/`)
