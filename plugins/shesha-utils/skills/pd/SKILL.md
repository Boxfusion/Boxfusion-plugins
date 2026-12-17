---
name: pd
description: >
  Project Dictionary lookup (read-only). Use when the user types /pd (optionally with a question or task), or asks
  a plain question about a Shesha project's entities, how they link, reference lists, background jobs or business
  rules while the repo has a committed `dictionary/` folder. Reads `dictionary/INDEX.md` first and goes straight
  to the right files instead of reading the whole backend.
---

# /pd — orient from the project dictionary

The repo carries a `dictionary/` folder (made by the `project-dictionary` skill). Use it as the map before touching the code.

## Steps

1. **Find the folder.** Look for `dictionary/INDEX.md` in the current repo (git top-level of the working directory; in a worktree, the worktree
   has it too if the branch does). Not there? Check the sibling main checkout. Still nothing: say "no dictionary in this repo" and offer
   `python "<project-dictionary skill dir>/scripts/build_dictionary.py" add-project <name> --src <backend/src>` then `publish <name>`. Do not scan the backend instead unless asked.
2. **Read `dictionary/INDEX.md` only** (one file). Check the `Generated` line and commit: if the repo has moved on a lot since
   (`git log --oneline <commit>..HEAD -- backend | wc -l`), tell the user in one line that the map may lag and offer `publish`. If the commit is not in this
   clone (the folder was published from another checkout), say the staleness cannot be checked and go by the `Generated` date.
3. **Route the question.** From the INDEX tables pick the entities, reference lists, jobs and wiki pages that matter. Then open only:
   - the **File** paths in the table for those entities,
   - `dictionary/entities.json` for fields, limits and every link (grep the entity name, don't read the whole file),
   - the matching `dictionary/wiki/` page or `rules.json` entry for the business reason.
4. **Answer from that**, say which dictionary entries you used, and name the files you will change or read next. If the argument after `/pd` is a task
   (not a question), give the short route first ("start in X, then Y, check rule Z") and carry on with the task from there.
5. **Do not** read the whole backend, fetch the wiki from Azure, or re-extract entities for a lookup. Read code beyond the routed files only when the dictionary is silent or contradicts what you see, and say so.

## Notes
- Structure only: the dictionary does not read fluent mappings, BPMN or views; for those, open the code the INDEX points to.
- A settled business rule from the conversation: offer one line "add this to the dictionary?" and use `add-rule` (see the `project-dictionary` skill). Republishing is automatic once a repo has the folder.
- Never put passwords, tokens or connection strings into the dictionary.
