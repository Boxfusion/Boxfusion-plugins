# Source gathering for Option 1 (New wiki gen)

Read this at step 3 of Option 1. It is the source decision tree, running SheshaExplorer, and the fallbacks.
Section names used in `SKILL.md` (FIRST RUN, GENERATOR MEMORY, Wiki sections generated) are defined there.

### Source decision tree — follow this exactly before generating anything

**Ask about a training/user manual FIRST, independent of the code-source branch
below.** A training manual, user guide, or BA document answers Roles &
Permissions, Validation Rules (exact error strings), Lifecycle Map (real
approval/QA chains), and Glossary better than code reflection ever can —
these sections describe intended business behaviour, not implementation, and
a graph or source pass cannot substitute for it. This step runs regardless
of which code-analysis path is used below; it is not a fallback for when code
analysis fails.

```
Does the developer have a training manual, user guide, or BA document
(uploaded, pasted, or a known file path)?
  YES → read it fully. Extract directly into wiki-gen/memory.md:
          - Section 1 (Roles) — the role/permission table and per-role capabilities
          - Section 2 (Validation Rules) — exact error message strings verbatim
          - Section 4 (Approval Hierarchy) — named approval/QA chains, statuses
          - Section 5 (Term Mappings) — its glossary, verbatim definitions
        This content is real and verified (it describes intended business
        behaviour), not inferred — write the corresponding wiki sections
        as confirmed fact, not as a hedged guess.
        If the manual contradicts itself (e.g. a role's stated QA level differs
        between two sections), surface the contradiction explicitly rather
        than silently picking one. Do NOT add business-context claims (e.g. a
        specific country, regulator, or compliance body) that aren't actually
        in the manual — cite only what the document says, even if a plausible-
        sounding detail would make the wiki read more complete.
  NO  → these sections will need memory.md Section 1/2/4/5 or a Coverage Gap;
        proceed to the code-source branch below regardless.

Does wiki-gen/graphs/ contain a graph-{date}.json?
  YES → use most recent graph as primary source → go to GENERATE
  NO  ↓

Are compiled .dll files OR .cs source files available at a known path?
  YES → run SheshaExplorer (see RUNNING SHESHAEXPLORER below) — use
        --dll-path if a build exists, otherwise --source-path (no build
        needed, same graph shape, real coupling/risk scores either way).
        Don't ask the developer to build just to satisfy this step if
        --source-path will do.
  NO  ↓

Is there existing documentation to discover? Check in this order:
  1. README.md in repo root
  2. /docs/ directory — any .md files
  3. Inline XML doc comments on public methods (/// <summary>)
  4. CHANGELOG.md or CHANGELOG in root
  5. ADO Wiki pages if a wiki URL is provided
  Any found → use as source, declare Coverage Gaps for code analysis sections
  NONE found → generate a full stub: every section gets its structural
        template, learning objective, and a `> [!WARNING]` Coverage Gap
        callout explaining what's needed to fill it. This is a valid,
        complete output — not a failure state.
```

For each source found: note what it covers and what it misses. Merge all
sources into a single unified wiki rather than picking just one.

### RUNNING SHESHAEXPLORER (build the relationship graph)

Runs the SheshaExplorer tool to build the relationship graph, either against
compiled DLLs or directly against `.cs` source — no build required either way.
Saves `graph-{date}.json` to `wiki-gen/graphs/`. This is the richest source
for GENERATE — prefer it over documentation discovery whenever either mode is available.

**Prerequisites**: .NET 8 SDK — which every Shesha developer already has.
No other install required. `--source-path` mode needs no compiled build at all.

**Steps**:
1. Ensure `wiki-gen/` exists (run the FIRST RUN scaffold in SKILL.md if not)
2. Ask what's available: a compiled build (`--dll-path`), source (`--source-path`),
   or both. **If both are available, always run both together** — the combined
   pass is strictly more detailed than either alone (see WHY COMBINED MODE
   MATTERS below), not just a nice-to-have. Don't ask the developer to build
   just to get a `--dll-path` if they don't already have one; source alone is
   a complete, non-degraded pass on its own.
3. Run SheshaExplorer:

**With both a compiled build and source — the richest pass, run this whenever both exist:**
```bash
# --source-path is listed first because it runs first internally: source
# runs before the DLL pass and becomes the base graph, then the DLL pass
# contributes anything reflection alone found that source parsing didn't.
dotnet run --project wiki-gen/shesha-explorer/src -- \
  --source-path ./src/YourProject.Web.Host/ \
  --dll-path ./src/YourProject.Web.Host/bin/Release/net8.0/ \
  --namespace YourCompany \
  --output ./wiki-gen/graphs/graph-$(date +%Y-%m-%d).json
```

**With only a compiled build:**
```bash
dotnet run --project wiki-gen/shesha-explorer/src -- \
  --dll-path ./src/YourProject.Web.Host/bin/Release/net8.0/ \
  --namespace YourCompany \
  --output ./wiki-gen/graphs/graph-$(date +%Y-%m-%d).json
```

**With only source — no build needed** (parses `.cs` files directly via Roslyn's
`AdhocWorkspace`; produces the same graph shape, including real coupling and risk
scores — this is not the degraded fallback that raw text-reading is):
```bash
dotnet run --project wiki-gen/shesha-explorer/src -- \
  --source-path ./src/YourProject.Web.Host/ \
  --namespace YourCompany \
  --output ./wiki-gen/graphs/graph-$(date +%Y-%m-%d).json
```

Two optional flags apply to the `modules` block (only with `--source-path`):
`--nuget-cache <path>` (default: `NUGET_PACKAGES`, else `~/.nuget/packages`) and
`--module-packages Shesha.,Boxfusion.,YourCompany.` (package id prefixes to open for
modules and entities; add your own company prefix if it ships shared modules).

Or on Windows (combined mode shown; drop whichever flag doesn't apply):
```powershell
$date = Get-Date -Format "yyyy-MM-dd"
dotnet run --project wiki-gen/shesha-explorer/src -- `
  --source-path ./src/YourProject.Web.Host/ `
  --dll-path ./src/YourProject.Web.Host/bin/Release/net8.0/ `
  --namespace YourCompany `
  --output ./wiki-gen/graphs/graph-$date.json
```

4. Once `wiki-gen/graphs/graph-{date}.json` exists, continue the source
   decision tree at GENERATE.

### WHY COMBINED MODE MATTERS — not just "more data"

Reflection (`--dll-path`) alone has a real, confirmed blind spot: it graphs an
entire Controller class as **one node** and never walks its individual action
methods — so it can't classify Commands vs Queries per endpoint, and it can
never see permission attributes on Controllers at all (`Reflect.cs`'s
non-AppService type handling never loops a type's methods). Source analysis
(`--source-path`) already walks every controller action individually and
checks both method- and class-level `[ShaAuthorize]`/`[Authorize]`/
`[AbpAuthorize]` attributes. Confirmed on a real project: reflection alone
found **zero** permission edges; the combined pass found **54**, including
real permission constant values, not just placeholders. Running both isn't
optional polish — it's the difference between a Roles & Permissions section
that's a Coverage Gap and one with real content.

### Finding your DLL path

```bash
# Linux / Mac
find . -name "*.dll" -path "*/bin/Release/*" | grep -v obj | head -5

# Windows PowerShell
Get-ChildItem -Recurse -Filter "*.dll" -Path "./bin/Release" | Select-Object -First 5
```

### If SheshaExplorer crashes or finds zero nodes

Do NOT modify the C# source. Instead:
- If crash on `--dll-path`: check the error message. Most crashes are missing
  ASP.NET Core shared framework DLLs — the `AssemblyResolve` handler in Reflect.cs
  suppresses these, but if it still crashes, retry with `--source-path` instead
  (it needs no build at all, so a broken/incompatible DLL set can't affect it).
- If crash on `--source-path`: check the error message — usually an unparseable
  file. Try narrowing `--namespace` first; if it still fails, fall back to
  manual source reading (see SOURCE FILE READING below) as a last resort.
- If zero nodes: add `--namespace YourCompany` to filter to your project's types.
  Without it the tool reflects every Shesha framework type, not your code.
- If DLL path wrong: verify with `dotnet build --configuration Release` first,
  or switch to `--source-path` and skip the build entirely.

Report the error clearly. Offer three choices:
```
SheshaExplorer encountered an issue: {error message}

Options:
  A) Retry with --source-path instead of --dll-path (no build needed), or vice versa
  B) Fall back to manual source reading — no graph, degraded output (no
     coupling/risk scores) — but works now
  C) Proceed without a graph — generate from README/memory only
```
Wait for user choice. Do not attempt to fix the C# code.

### What the explorer discovers

- **AppService methods** — classes inheriting `ApplicationService` or `IApplicationService`
- **Domain entities** — classes with `[Entity]` attribute or inheriting `Entity<T>`, `FullAuditedEntity`
- **Repositories** — `IRepository<T>` implementations
- **API endpoints** — one node **per action method** carrying an HTTP verb attribute,
  **only when `--source-path` is involved** (alone or combined with `--dll-path`).
  `--dll-path` on its own graphs an entire Controller class as one node and never
  walks its individual actions at all — a confirmed limitation, not a simplification;
  see WHY COMBINED MODE MATTERS above
- **Permissions** — every `[ShaAuthorize(...)]` / `[Authorize(...)]` / `[AbpAuthorize(...)]`
  value, checked at the method level first, then the containing class — a bare
  attribute with no permission string still produces a real `AuthenticatedOnly`
  permission node rather than being silently treated as "none found". Like API
  endpoints, this only happens when `--source-path` is involved; `--dll-path`
  alone only extracts permissions for AppService methods, never Controllers

- **Modules, packages and entities per module** — a separate `modules` block in
  graph.json, written whenever `--source-path` is involved (it needs the csproj files).
  It holds: every csproj with its `PackageReference` / `ProjectReference` entries
  (`$(SheshaVersion)`-style versions resolved from the `.props` files), every module
  class with its `[DependsOn]` targets in both directions, and the entities of each
  assembly. Package modules and entities are read from the local NuGet cache by
  reading assembly metadata only (nothing is loaded or run), for packages whose id
  starts with `Shesha.` or `Boxfusion.` (change with `--module-packages`) and their
  transitive dependencies of the same kind. Each package entity carries `usedByRepo`
  (its name appears in this repo's source). It is separate from graph nodes on purpose,
  so coupling, risk and dead-code numbers are unaffected. If the NuGet cache is
  missing or a package was never restored, the report says so in `modules.notes`
  instead of failing; run `dotnet restore` and re-run to fill the gap

- **Workflow definitions** — a separate `workflows` block (needs `--source-path`): every
  class deriving `WorkflowDefinition` with its discriminator, display name and the instance
  entity it creates, the `ServiceTask` classes acting on that entity, and the status enum
  those tasks set, in value order. The wiki lists them in tables, like every other
  section, with no diagrams or explanation. The BPMN steps themselves are not read: they live
  in the database, and reading them would be a separate opt-in step (read-only, credentials
  never written to graph.json or the wiki) that is not built
- **Entities used from each dependent module** — `modules.modules[].entitiesUsed`: for every
  package module, the entities of its assembly whose names appear in this repo's source. The
  wiki states them per module, so a reader sees which Shesha entities each dependency
  contributes, not just which modules exist
- **Domain model facts** — a separate `domainModel` block (needs `--source-path`): every
  entity's public properties and base type, and the links between entities (a property whose
  type, or collection item type, is another entity; or a base class that is one). Entities
  from Shesha packages appear as link targets when this repo's source names them. These are
  facts only. The model groups them into domain areas and writes the descriptions and the
  `classDiagram`s when it writes the Domain Model page

Then runs cellular automaton propagation, scores coupling depth, computes composite
risk scores (coupling × smells × hotspot × **git-churn multiplier** — how often the
file has actually changed recently, when `--source-path` is involved, alone or
combined, against a git repo), identifies dead code (via real Roslyn
symbol-reference checking when `--source-path` is involved, or the reachability
heuristic when it's `--dll-path` alone), and flags naming/CQS/**cyclomatic-complexity** smells.

### Source file reading (true last resort — SheshaExplorer itself failed)

Only reach for this when SheshaExplorer has been tried with **both** `--dll-path`
and `--source-path` and both failed (e.g. genuinely unparseable source, or a crash
neither mode can route around). This is a materially worse fallback than
`--source-path`, not an equivalent alternative — reading `.cs` files directly as
plain text has no CA propagation, so it cannot produce coupling scores, risk
scores, dead-code detection, or cyclomatic-complexity smells. When this is the
only option, apply the same classification rules as Reflect.cs by eye:
- **AppService methods**: classes inheriting `ApplicationService` or `IApplicationService`
- **Domain entities**: classes with `[Entity]` attribute or inheriting `Entity<T>`, `FullAuditedEntity`
- **Repositories**: `IRepository<T>` implementations
- **API endpoints**: controller actions with HTTP verb attributes
- **Permissions**: every `[ShaAuthorize("...")]` value

Declare a Coverage Gap explicitly for the sections this can't produce (Complexity
Hotspots, Dead Code Report) rather than guessing at numbers by hand.
