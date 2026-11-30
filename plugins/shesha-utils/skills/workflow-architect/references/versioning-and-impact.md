# Versioning and running-instance impact

Read before changing any workflow definition that has ever been published. Evidence: [engine-evidence.md](engine-evidence.md) §10.7.

## Contents
1. How versions behave
2. Safe change procedure
3. The contract to preserve
4. Running instances: options
5. Impact analysis (design section)

## 1. How versions behave

- `WorkflowDefinition` is a versioned configuration item: `VersionNo` and `VersionStatus` (1 Draft, 2 Ready, 3 Live, 4 Cancelled, 5 Retired). Exactly one Live version per definition. The designer edits only the latest Draft and creates new versions from the latest Live or Cancelled one.
- **Each instance points at the definition row (version) it started on**, so making a new version Live does not move running instances.
- **The schema is re-read from that row on every step.** Overwriting the schema of a row that has running instances changes their behaviour at their next step.
- **The server does not stop this:** `UpdateSchema` has no status guard. `backend.mjs` refuses it.
- **Deploying a schema deletes `UserTaskConfiguration` and start-event rows whose element ids are no longer in it.** Instances waiting on a removed task lose their task configuration.
- **The only built-in way to move an instance to a newer version** is resubmit with `UseLatestVersionOfWorkflowDefinition`. It re-points the instance and replays it from the start, skipping completed user tasks (`IsResubmit` is true in service tasks; with `TreatServiceTasksAsCompleted`, service tasks are skipped).

## 2. Safe change procedure

1. `backend.mjs versions --module M --name N`: find the latest version and its status.
2. `backend.mjs instances --module M --name N`: running instances per version.
3. Export the Live schema. This is the baseline and the source of element ids and uids.
4. Build the new schema from the baseline. Keep the element ids (`bpmnId`) and decision `uid`s.
5. `version-diff.mjs <live>.bpmn <new>.bpmn --instances <tmp>/instances.json`. Every HIGH item needs a design decision (§4).
6. `backend.mjs new-version --id <latest Live id> --write`: creates a Draft copy.
7. `backend.mjs update-schema --id <Draft id> --schema <new>.bpmn --write`: Draft only, and validates.
8. Test on the local backend (`walk.mjs`), including an instance started on the **old** version that continues after the new one is published, when old instances must keep working.
9. `backend.mjs publish --id <Draft id> --to live --write`, only with approval. Publishing retires the previous Live version; its running instances stay on it.

For distribution, export the configuration package from the admin portal after publishing. Do not hand-edit package JSON: it carries `Id`, `OriginId`, `VersionNo` and `VersionStatus`.

## 3. The contract to preserve

These identifiers are referenced by running instances, code, forms and reports. Changing one is a **breaking change**: it needs approval and an instance plan.

| Identifier | Referenced by |
|---|---|
| user-task and event element ids | waiting instances, `UserTaskConfiguration`, forms (`userTaskContext.userTaskUid`), progress indicator |
| decision uids | open tasks, form scripts completing with a uid, jsonLogic conditions |
| decision aliases | C# completing by alias (manager actions), reports |
| task aliases | C# constants, `workflowPath.<alias>` expressions, reports |
| message names / name expressions | `EmitMessageAsync` callers, open subscriptions |
| service-task class + module | the engine's type resolution; the class must exist before deploy |
| process variable names | service tasks, expressions, forms |

## 4. Running instances: options

| Option | When | Cost |
|---|---|---|
| **Finish on the old version** (default) | the change is additive or only affects new work | none; old and new run side by side until the old ones complete |
| **Preserve the contract** | a change is needed, but ids, uids, aliases and messages can stay | design effort; usually possible |
| **Resubmit with latest** | instances must follow the new rules | replay from the start; completed user tasks are skipped, but service tasks re-run unless `TreatServiceTasksAsCompleted`. Every service task must handle `IsResubmit`. Test on the local backend first. |
| **Cancel and restart** | the business accepts restarting in-flight items | business impact; needs approval |
| **Overwrite the Live schema** | never | instances change mid-flight with no record; deploy removes task configurations |

## 5. Impact analysis (design section, Extension / Modify)

```markdown
### Version impact
- Current: <module/name> v<n> Live (<id>); running: <counts by status per version>
- Target: v<n+1> (new Draft from v<n>)
- version-diff.mjs: HIGH <n> · MEDIUM <n> · INFO <n> (output attached)
| Change | Risk | Decision (keep identifier / accept + plan) | Instance plan |
- Instance plan: <finish on old version | resubmit-with-latest for <which> after <test> | ...>
- Code that must change in step with the schema (aliases, messages, service tasks): <list>
```
