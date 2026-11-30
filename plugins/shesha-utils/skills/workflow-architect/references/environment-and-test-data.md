# Local environment and synthetic test data (Stage 4a)

Implement and Modify follow the normal developer workflow, entirely locally. The skill may create, modify and delete data in the **local development database**. It never connects to production or shared environments.

## Contents
1. Working copy
2. Environment check
3. Database, migrations, backend
4. Synthetic test data
5. Clean-up and reproducibility

## 0. Ask once, before Stage 4a starts

Settle these in **one** question round at the design checkpoint (or the first moment Stage 4a is reached), never mid-run:

| Ask | Why |
|---|---|
| Admin login for the local backend: `WA_BACKEND_USER`/`WA_BACKEND_PASSWORD` in the session, or the repo's git-ignored credentials file (e.g. `.sheshadev.local.json` named in CLAUDE.md). Test one login before relying on it; the framework default (`admin`/`123qwe`) is often changed. | Every script needs it; a wrong guess burns a login attempt and a round-trip. |
| **Who runs the backend and the portal:** the developer (Visual Studio / VS Code) or the agent (`dotnet run`, `npm run dev`). Same port, so only one can. | Two processes fighting for :21021 and :3000; the developer may want to watch. |
| Where the host writes its log (`App_Data/Logs` under the build output for `dotnet run`; may differ under IIS Express). | Service-task errors are only readable there (engine-evidence E10/E12). |
| Publishing locally after the API walk passes: allowed? | The portal walk from "Create New" needs the Live version (or use `definitionId`; see validation-matrix). Asking now avoids a late deploy-gate stop. |

## 1. Working copy

1. If the repository is not local, clone it. Remote URL: ask, or `git remote -v` of a sibling checkout.
2. Create a feature branch (`feature/wa-<process>`) or a dedicated worktree (`git worktree add ../<repo>-wa-<process> -b feature/wa-<process>`). Prefer a worktree when the developer has uncommitted work in their checkout. Never implement in the developer's main working copy.
3. Commit in logical steps on the branch. Merging, pushing and pull requests need the developer's instruction.

## 2. Environment check (before running anything)

```bash
node <skill>/scripts/env-check.mjs <repo-or-worktree> [--environment Development]
```

- **LOCAL**: continue.
- **REFUSE**: a non-local database or service would be used, or a configuration file could not be read. Stop. Show the developer what was found (keys and hosts, never values) and propose a local configuration:
  - user secrets (`dotnet user-secrets set "ConnectionStrings:Default" "<local>"` in the host project);
  - or a git-ignored `appsettings.Development.json`.

  Never edit committed configuration to point at a local database.
- Services the app expects (SMTP, storage, SMS, external APIs): if they are configured non-locally, disable them for the local run or ask. Never send real messages from a test run.
- Credentials, infrastructure or shared services that are not available: explain the dependency and ask for guidance.

## 3. Database, migrations, backend

| Step | How (follow the repository's convention) |
|---|---|
| Local database | the instance named in the local connection string (`.`, `(localdb)\MSSQLLocalDB`, or a docker-compose service). For a fresh database use a new catalogue name (`<App>_wa_<process>`) so existing development data is untouched.<ul><li>**Shesha apps do not create a database from migrations on an empty catalogue.** Start from the repo's `<App>.bacpac`: `SqlPackage /Action:Import /SourceFile:<App>.bacpac /TargetServerName:. /TargetDatabaseName:<App>_wa_<process> /TargetTrustServerCertificate:True`. Run it from PowerShell, because Git Bash rewrites `/Option:` arguments.</li><li>The blank database's admin login is the framework default; use it only for that local catalogue.</li><li>Point the run at the catalogue with the env var `ConnectionStrings__Default`, and check it with `env-check.mjs`.</li></ul> |
| Migrations | the app applies FluentMigrator migrations on start (Shesha), or run the repository's migration command. New migrations come from `domain-model` / `shesha-workflow`. |
| Build | `dotnet build` on the solution (0 errors) |
| Run | if the developer runs IIS Express from Visual Studio, **do not relaunch IIS Express outside Visual Studio**; ask them to restart, or take over the port with Kestrel only if they agree (see `shesha-form-edit` `references/backend-restart.md`). Headless: run the built host DLL with `ASPNETCORE_ENVIRONMENT=Development` and the local URL, in the background. |
| Ready | poll `GET <url>/api/services/SheshaWorkflow/WorkflowDefinition/GetAll` (401 or 200 means it is up). **After a bacpac import, dynamic CRUD returns 404 until the second boot:** restart once. A new entity can also need two boots. If one entity still 404s while others answer, it has no dynamic CRUD at all (E16); restarting will not help. Use a free port (e.g. 21031) so the developer's own instance keeps running. Stop only the process whose loaded modules come from your worktree. |
| Frontend (when forms are in scope) | the repository's admin portal dev server pointed at the local backend: `BACKEND_URL=http://localhost:<port> npx next dev -p <port>` (Shesha portals read `BACKEND_URL`). Add the portal origin to the backend's CORS list (`App__CorsOrigins`). |
| Developer's backend already running from the worktree (Visual Studio holds the DLLs) | build to a separate folder (`dotnet build <Web.Host.csproj> -o <tmp>/host`), run that build on another port with the same local catalogue, and run a portal on another port against it. Tell the developer to rebuild in Visual Studio to get the same code on their own instance. |
| Configuration the sandbox lacks (forms of the module) | copy Live forms from the developer's local dev database (read-only query of `Frwk_FormConfigurations` + `Frwk_ConfigurationItems`), then Create → UpdateMarkup → publish through the form API; or the admin portal's export/import |

**Slow or hung requests.** `backend.mjs create` / `update-schema`, `Process/Start` and `UserTaskComplete` can take 1-2 minutes, and hang outright when the backend already has stuck requests. Set an explicit timeout on these calls instead of waiting indefinitely. A hung call is cured by restarting the backend, not by retrying against it. After the restart, retry once. If it hangs again on the same process, suspect the process design rather than the environment: a large process with many return loops can make the engine's progress-indicator path enumeration effectively endless, and wrapping the process body in one embedded subProcess avoided it in one case.

**Portal task links.** Observed on one project's portal: a user-task page opened without the todo id in its URL rendered blank, and the details call failed with `UserTaskDetails?todoId=null` (400). Portals differ, so confirm the task URL pattern on the project at hand. `ui-walk.mjs` builds it from the scenario's `taskPath` (default `/shesha/workflow-action?id={id}&todoid={todo}`, the todo id coming from `Process/MyActiveTodoItems`). Set `taskPath` when the portal differs, and any hand-written helper must pass the todo id too.

Backend credentials for the skill's scripts come from `WA_BACKEND_USER` / `WA_BACKEND_PASSWORD`, set in the session by the developer. They are never written into files.

## 4. Synthetic test data

**Discover the repository's conventions first:** integration test helpers (`*TestUsers*`, `CreateUserAsync`, Testcontainers base classes), seed migrations, `.env.example` test-role registries (some repos list QA roles in `CLAUDE.md`). Reuse them.

Data needed for a workflow scenario:
- one user (and person) per actor in the assignment matrix;
- role appointments;
- positions and appointments (and supervisor posts) for position-based or chain assignments;
- the organisational records the assignment rules walk;
- the domain records the process runs on.

| Record | API route observed in Shesha repositories (confirm against the repo helper before first use) |
|---|---|
| User + person | `POST /api/services/app/UserManagement/Create {userName, password, passwordConfirmation, firstName, lastName, emailAddress, typeOfAccount: {itemValue: 1}}`. This is verified, and is the same route as the Boxfusion test framework's `CoreTestHelper.AddUserAsync`. |
| Role | must exist as configuration (Live): config package, migration, or admin UI. Look it up by name: `backend.mjs roles --name <text>` |
| Role appointment | Shesha ≥ 0.43.40: `POST /api/services/app/ShaRoleAppointedPersonActions/AddToRole {roleId, personId}` (the generic CRUD is locked). Older versions: generic CRUD `Shesha/ShaRoleAppointedPerson/Crud/Create {role:{id}, person:{id}}`. `seed.mjs` tries both. |
| Positions, org units | Shesha.Enterprise entities via dynamic CRUD (`/api/dynamic/<module>/<Entity>/Crud/Create`). Confirm the entity names with `Metadata`/`EntityConfig` on the backend. |
| Position appointments | **No dynamic CRUD on Shesha.Enterprise 0.43** (404, engine-evidence E16). Use the module's own app service if it has one. Otherwise insert `wa-test-` rows into the local `entpr_PositionAppointments` (`PersonId`, `PositionId`, `AppointmentStartDate` in the past, `Frwk_Discriminator='entpr.PositionAppointment'`). `IsActive` is computed from the dates. Then verify through the app's own lookup (e.g. its "get supervisor" endpoint). |
| Files (ID documents, attachments the forms require) | `seed.mjs` `files` → `POST /api/StoredFile/Upload` (`ownerId`, `ownerType`, `propertyName` or `filesCategory`, file named `wa-test-…`) |
| Domain records | the module's dynamic CRUD or app services, as the UI would create them |

**Seed what the forms need, not only what the workflow needs.** An API walk sends exactly the scenario data and passes. The portal runs the real form scripts, which dereference much more: profile location, banking details, ID document, `data.travellerDetails.location.id` without a null check. Missing data there shows up as one failure per portal step. Before seeding:
1. list the fields marked required, and the object paths the task forms' scripts read (`grep -o 'data\.[a-zA-Z.]*\.id'` over the form markup is a quick start);
2. prefer **cloning a real record** of the same kind into a `wa-test-` copy (same nested references) over building a minimal one;
3. cover the model properties each service task reads (backend-engineering §6). A null there fails the step.

Rules:
- Prefix everything with **`wa-test-`** (usernames, names, emails `@wa-test.local`), so the data is recognisable and removable.
- **Idempotent seeding:** look up by the unique name first and create only what is missing. Re-running a scenario must not duplicate data.
- Use `node scripts/seed.mjs <seed.json> --url <local> --out <tmp>/ids.json` (idempotent; refuses unprefixed data). The ids feed `walk.mjs --ids`.
- One **scenario seed file** per test scenario (users, roles, appointments, records, and the walk scenario users), kept in the temp directory or, if the developer wants it kept, under the repository's test folder.
- Test passwords: a single value from `WA_TEST_PASSWORD` in the session. Never a real password, and never committed.
- Do not change existing records. When a scenario needs an existing record changed, create a `wa-test-` copy instead.

## 5. Clean-up and reproducibility

- Report the seed summary (what was created) in the implementation report.
- Offer clean-up: delete `wa-test-` records, or drop the dedicated catalogue. Never delete non-prefixed data.
- Workflow instances started by tests stay in the local database unless cleaned. They are local only, but list them in the report (`walk.mjs` prints the instance ids).
