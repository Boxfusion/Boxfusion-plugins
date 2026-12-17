# Option 2: Add to wiki

Read this before starting Option 2. Section names used here (GENERATOR MEMORY) are defined in `SKILL.md`.

## Add to wiki

**Purpose**: Take new information — an unordered dump of developer notes, or
answers to specific Coverage Gaps — and merge it into the wiki that already
exists on disk, working out for yourself where each piece of content belongs.
This is the incremental path: it never creates a new whole-project snapshot
folder (that's Option 1's job); it edits the most recent one in place.

**This must work from a cold start.** Nothing here may depend on anything
said earlier in the conversation — the developer may run this in a brand-new
session with no memory of a prior "New wiki gen" run. Every fact needed to
place content correctly is re-derived from disk, every time.

**Steps**:
1. Find the most recent `wiki-gen/wikis/wiki-{project-name}-{YYYY-MM-DD}/`
   folder (highest date). If none exists, stop and tell the user to run
   Option 1 first — there is nothing yet to add to.
2. Read that folder's `Home.md`, `.order`, and every section `.md` file.
   Build a mental map of what topic each existing page already covers, and
   scan them (plus `Home.md`) for `> [!WARNING]` Coverage Gap callouts —
   these are known, named holes worth offering to fill first.
3. Read and normalise `wiki-gen/memory.md` per GENERATOR MEMORY in SKILL.md.
4. Get the new content from the user — either:
   - **Raw notes**: pasted, uploaded, or typed, in any order, any format
   - **Interview answers**: if the user wants to be walked through known
     gaps instead of dumping notes, use the Question bank below, one
     question at a time, prioritising sections tied to an existing Coverage Gap
5. For each discrete fact/note, infer its destination in this order:
   a. **Structured memory.md section** (Domain Context / Roles / Approval
      Hierarchy / Validation Rules / Term Mappings / Anything Else) — if the
      note is durable cross-cutting context rather than something that
      belongs on one page, append the raw text there (do not normalise yet —
      normalisation happens at the next full generation pass)
   b. **An existing section page** — if the note's topic matches a page
      already in the folder, merge it into that page at the right
      subsection. If it fills a declared Coverage Gap, replace the gap
      callout with the real content instead of leaving both side by side
   c. **A new page** — if it doesn't fit anywhere existing, propose the new
      page's number, filename, and one-line scope to the user and get
      confirmation before creating it
6. If a note is genuinely ambiguous (fits two pages equally, or is too vague
   to place), ask the user one targeted clarifying question for that note
   rather than guessing silently
7. After all notes are placed: update `.order` if a page was added or
   reordered, update `Home.md`'s nav/learning objectives if a new page
   exists, then render the changed pages as an in-chat Markdown artifact
   with a short diff summary (what changed, where)
8. Same as Option 1: never push anywhere automatically. This only ever
   edits local files; publishing is a manual step the user takes separately

See `INSPECT.md` for the deeper interview protocol (severity-scored gap
report, one-question-at-a-time walkthrough) when the user wants a full
audit-then-interview pass rather than a quick notes dump.

**Question bank** (ask one at a time, in priority order):

*Domain Context:*
- "Do you have a training manual, user guide, or BA document for this system? If so, share it — it usually answers Roles, Validation Rules, the Lifecycle Map, and Glossary directly, better than anything code analysis alone can produce." (ask this one first — it can short-circuit most of the remaining questions below)
- "In one or two sentences, what does this system do in business terms — not technical terms?"
- "Who are the real-world users? What are their job titles or roles?"
- "What regulatory or compliance context does this system operate in? (e.g. government reporting, auditing standards)"
- "What does the business call this system? Is there a formal name beyond the codebase name?"

*Roles:*
- "What roles exist in the system? List them with a one-line description of each."
- "What can each role do? (edit, approve, view-only, admin)"
- "Are there any actions that only specific roles can perform?"

*Approval Hierarchy:*
- "Walk me through the main approval workflow. Who approves what, in what order?"
- "What happens when someone rejects or sends back at any step?"
- "Are the approvers identified by job title, role, or some other mechanism?"

*Validation Rules:*
- "What are the most common errors users see? Paste the exact error message text if you have it."
- "What fields are required vs optional? Are there uniqueness constraints?"
- "What business rules does the system enforce that aren't obvious from the code?"

*Term Mappings:*
- "Are there terms that users/BA use that are different from what the code calls them?"
  e.g. "Users say 'Actioner' but the code has ComponentPerson"
- "Are there any acronyms in the codebase that need explaining?"

*Anything Else:*
- "Is there anything a new developer would find confusing about this codebase that isn't obvious?"
- "Were there any major architectural decisions made that the team should know about?"
