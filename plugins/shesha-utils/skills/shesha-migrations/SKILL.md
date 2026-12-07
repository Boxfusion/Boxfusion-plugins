---
name: shesha-migrations
description: Gives every new FluentMigrator migration in a Shesha (.NET/ABP) project a unique migration number taken from the real current UTC time to the second, using a bundled script that also checks the repo for clashes. Use whenever creating, scaffolding or generating a database migration, a [Migration(...)] class, an M{timestamp}.cs file, a schema change, a new table or column, seed data, permission or reference-list migrations, or any OneWayMigration, even when another skill (domain-model, shesha-workflow, shesha-access-control, auditing-application-security) is writing the rest of the code. Also use to check a migration's number before committing or in review.
---

# Shesha Migrations: unique migration numbers

## Why this matters

FluentMigrator records every applied migration number in one `VersionInfo` table per database. A client database usually runs modules built by different teams and clusters, and they all write to that same table. If two modules use the same number, the second migration is treated as already applied and silently skipped, or the deployment fails.

Hand-picked numbers clash easily because people (and Claude) round them: `20261201120000`, `20261005153000`. Real UTC time down to the second almost never collides across projects.

## Scope: new migrations only

Number only the migrations you are creating now. Never renumber, rename or edit the number of an existing migration, even one with a rounded number. Databases that already ran it record it by number, so changing it makes it run again, or be skipped, in every environment. If an existing clash is suspected, report it to the user instead of fixing it.

## Workflow

1. Get the numbers from the script, run from inside the repo (Node 18+):

   ```bash
   node <skill-dir>/scripts/migration-number.mjs             # one migration
   node <skill-dir>/scripts/migration-number.mjs --count 3   # three migrations in this change
   ```

   The script takes the current UTC time, steps forward a second at a time past any number already used in the repo, and skips seconds ending in `00`. Use the printed numbers exactly as printed. Do not type a number yourself, round it, or reuse an example number from another skill or document.

   If the solution references modules from other repos that deploy to the same database, add `--root <path-to-other-repo>` (repeatable) so their numbers are avoided too.

2. Use the number in both the attribute and the class and file name, where `{Number}` is the script's output:

   ```csharp
   // Migrations/M{Number}.cs
   [Migration({Number})]
   public class M{Number} : Migration
   ```

   With several migrations in one change, use the numbers in the order the migrations must run.

3. Check before finishing:

   ```bash
   node <skill-dir>/scripts/migration-number.mjs --check path/to/M{Number}.cs
   ```

   It fails if the number is not a real date-time, ends in `00`, is already used elsewhere in the repo, or does not match the `M{number}` class name. Fix only the new file, then re-run.

## If the script cannot run

Without Node, take the time from the shell and still follow the same rules (real seconds, not ending in `00`, search the repo for the number first):

```bash
date -u +%Y%m%d%H%M%S                                  # bash
[DateTime]::UtcNow.ToString('yyyyMMddHHmmss')         # PowerShell
```

## Other skills

Skills that generate migrations (shesha-workflow, shesha-access-control, auditing-application-security, domain-model) show placeholders such as `{yyyyMMddHHmmss}` or example numbers. Take the number from this skill's script instead.
