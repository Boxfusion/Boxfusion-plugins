"""Script vault: account (this folder) > project > environment > script, like Azure's management plane.

Layout under ~/.claude/script-vault/ (the "account"):
  <project>/<environment>/env.json       {"url": "...", "notes": "...", "vars": {"NAME": "non-secret value"}}
  <project>/<environment>/scripts.json   {"<script>": {description, tags, risk, runner, file}}
  <project>/<environment>/<file>         the script itself (copied in by add-script)
  index.json                             generated catalogue (no script bodies) read by the dictionary

Never store passwords or tokens here: vars are exported to the script's environment and shown in the page.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path

ROOT = Path.home() / ".claude" / "script-vault"
TRASH = ROOT / ".trash"
NAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
RISKS = ("read-only", "modifies", "destructive")
POWERSHELL = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass"]
WAIT_POLL_SECONDS = 1
RUNNERS = {"pwsh": POWERSHELL, "bash": ["bash"], "python": [sys.executable], "node": ["node"]}
EXT_RUNNER = {".ps1": "pwsh", ".sh": "bash", ".py": "python", ".js": "node"}


def check_name(value, label):
    """Reject names that could escape the vault folder or break a protocol link."""
    if not NAME_RE.match(value):
        raise SystemExit(f"Invalid {label} '{value}': use letters, digits, dot, dash, underscore (max 64).")
    return value


def read_json(path, default):
    """Read JSON from a path, or return the default when it is missing."""
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def write_json(path, value):
    """Write pretty JSON, creating the folder when needed."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=1, ensure_ascii=False), encoding="utf-8")


def env_dir(project, env):
    """Return the validated folder of one environment."""
    return ROOT / check_name(project, "project") / check_name(env, "environment")


def export_index():
    """Rebuild index.json: every project, environment and script (metadata only)."""
    projects = {}
    for project_dir in sorted(p for p in ROOT.iterdir() if p.is_dir() and not p.name.startswith(".")):
        envs = {}
        for folder in sorted(p for p in project_dir.iterdir() if p.is_dir()):
            meta = read_json(folder / "env.json", {})
            scripts = read_json(folder / "scripts.json", {})
            envs[folder.name] = {
                "url": meta.get("url", ""), "notes": meta.get("notes", ""), "vars": meta.get("vars", {}),
                "scripts": [{"name": name, **{k: v for k, v in info.items() if k != "file"}} for name, info in scripts.items()],
            }
        projects[project_dir.name] = {"envs": envs}
    write_json(ROOT / "index.json", {"vaultCommand": f'python "{Path(__file__).resolve()}"', "projects": projects})


def cmd_add_env(args):
    """Create or update an environment (resource group) with its URL and non-secret variables."""
    folder = env_dir(args.project, args.env)
    meta = read_json(folder / "env.json", {})
    for key in ("url", "notes"):
        if getattr(args, key) is not None:
            meta[key] = getattr(args, key)
    for pair in args.var or []:
        name, _, value = pair.partition("=")
        meta.setdefault("vars", {})[check_name(name, "variable name")] = value
    write_json(folder / "env.json", meta)
    export_index()
    print(f"environment {args.project}/{args.env} saved")


def cmd_add_script(args):
    """Copy a script into an environment and register its description, tags, risk and runner."""
    folder = env_dir(args.project, args.env)
    source = Path(args.file).resolve()
    if not source.is_file():
        raise SystemExit(f"File not found: {source}")
    runner = args.runner or EXT_RUNNER.get(source.suffix.lower())
    if runner not in RUNNERS:
        raise SystemExit(f"Unknown runner; choose one of {', '.join(RUNNERS)}")
    name = check_name(args.name, "script name")
    folder.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, folder / source.name)
    scripts = read_json(folder / "scripts.json", {})
    scripts[name] = {
        "description": args.desc, "tags": [t.strip() for t in args.tags.split(",") if t.strip()],
        "risk": args.risk, "runner": runner, "file": source.name,
    }
    if args.autorun:
        scripts[name]["autorun"] = True
    write_json(folder / "scripts.json", scripts)
    export_index()
    print(f"script {args.project}/{args.env}/{name} saved ({args.risk}, {runner})")


def cmd_list(args):
    """Print the tree, optionally narrowed to a project or environment."""
    export_index()
    index = read_json(ROOT / "index.json", {"projects": {}})["projects"]
    for project, data in index.items():
        if args.project and project != args.project:
            continue
        print(project)
        for env, info in data["envs"].items():
            if args.env and env != args.env:
                continue
            print(f"  {env}  {info['url']}")
            for script in info["scripts"]:
                print(f"    {script['name']:<24} [{script['risk']}] {script['description']}")


def cmd_move(args):
    """Move a script to another environment (or project) and keep its metadata."""
    source, target = env_dir(args.project, args.env), env_dir(args.to_project or args.project, args.to_env)
    scripts = read_json(source / "scripts.json", {})
    info = scripts.pop(check_name(args.name, "script name"), None)
    if info is None:
        raise SystemExit("No such script.")
    target.mkdir(parents=True, exist_ok=True)
    shutil.move(str(source / info["file"]), str(target / info["file"]))
    moved = read_json(target / "scripts.json", {})
    moved[args.name] = info
    write_json(source / "scripts.json", scripts)
    write_json(target / "scripts.json", moved)
    export_index()
    print("moved")


def cmd_remove(args):
    """Remove a script from the vault (its copied file included)."""
    folder = env_dir(args.project, args.env)
    scripts = read_json(folder / "scripts.json", {})
    info = scripts.pop(check_name(args.name, "script name"), None)
    if info is None:
        raise SystemExit("No such script.")
    (folder / info["file"]).unlink(missing_ok=True)
    write_json(folder / "scripts.json", scripts)
    export_index()
    print("removed")


def cmd_edit(args):
    """Change a script's description, tags or risk, or replace its file, without re-adding it."""
    folder = env_dir(args.project, args.env)
    scripts = read_json(folder / "scripts.json", {})
    info = scripts.get(check_name(args.name, "script name"))
    if info is None:
        raise SystemExit("No such script.")
    if args.desc is not None:
        info["description"] = args.desc
    if args.tags is not None:
        info["tags"] = [t.strip() for t in args.tags.split(",") if t.strip()]
    if args.risk:
        info["risk"] = args.risk
    if args.autorun == "yes":
        info["autorun"] = True
    elif args.autorun == "no":
        info.pop("autorun", None)
    if args.file:
        source = Path(args.file).resolve()
        if not source.is_file():
            raise SystemExit(f"File not found: {source}")
        (folder / info["file"]).unlink(missing_ok=True)
        shutil.copyfile(source, folder / source.name)
        info["file"] = source.name
        info["runner"] = EXT_RUNNER.get(source.suffix.lower(), info["runner"])
    write_json(folder / "scripts.json", scripts)
    export_index()
    print(f"script {args.project}/{args.env}/{args.name} updated")


def to_trash(folder):
    """Move a folder into the vault trash (never deleted outright) and return where it went."""
    target = TRASH / f"{datetime.now():%Y%m%d%H%M%S}-{folder.relative_to(ROOT).as_posix().replace('/', '__')}"
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(folder), str(target))
    return target


def cmd_remove_container(args):
    """Remove a whole environment or project. Without --yes it only lists what would go."""
    folder = ROOT / check_name(args.project, "project")
    if args.env:
        folder = env_dir(args.project, args.env)
    if not folder.is_dir():
        raise SystemExit("Nothing to remove: no such project or environment.")
    names = [p.name for p in folder.rglob("*.json") if p.name == "scripts.json"]
    count = sum(len(read_json(p, {})) for p in folder.rglob("scripts.json"))
    label = f"{args.project}/{args.env}" if args.env else args.project
    if not args.yes:
        print(f"Would remove {label} with {count} script(s) in {len(names)} environment(s). Re-run with --yes to confirm.")
        return
    print(f"removed {label}; kept a copy in {to_trash(folder)}")
    export_index()


def build_run_command(runner, path, marker=None):
    """Command line for a script. With a marker, a PowerShell window stays open but writes its result to the marker file."""
    base = list(RUNNERS[runner])
    if runner != "pwsh":
        return base + [path]
    if marker is None:
        return base + ["-NoExit", "-File", path]
    quote = lambda text: "'" + str(text).replace("'", "''") + "'"
    # try/catch: a throw would otherwise end the whole command before the marker is written.
    body = (f"$e = 0; try {{ & {quote(path)}; if ($LASTEXITCODE) {{ $e = $LASTEXITCODE }} elseif (-not $?) {{ $e = 1 }} }} "
            f"catch {{ Write-Host $_ -ForegroundColor Red; $e = 1 }}; Set-Content -LiteralPath {quote(marker)} -Value $e")
    return base + ["-NoExit", "-Command", body]


def wait_for_finish(process, marker):
    """Block until the script is done and return its exit code (PowerShell windows stay open, so they signal through the marker)."""
    if marker is None:
        return process.wait()
    while process.poll() is None and not marker.exists():
        time.sleep(WAIT_POLL_SECONDS)
    if marker.exists():
        return int(marker.read_text(encoding="utf-8-sig").strip() or 1)
    return process.returncode


def notify_finished(label, code, seconds):
    """Show a Windows notification that a script finished, with its outcome and run time."""
    outcome = "finished" if code == 0 else f"failed (exit code {code})"
    minutes, secs = divmod(int(seconds), 60)
    took = f"{minutes} min {secs} s" if minutes else f"{secs} s"
    command = POWERSHELL + ["-WindowStyle", "Hidden", "-File", str(Path(__file__).with_name("notify.ps1")),
                            "-Title", "Project Dictionary", "-Message", f"{label} {outcome} after {took}"]
    subprocess.run(command + (["-Failed"] if code != 0 else []), check=False)


def cmd_run(args):
    """Run a registered script. Only names in scripts.json can run; nothing is taken from the caller."""
    folder = env_dir(args.project, args.env)
    info = read_json(folder / "scripts.json", {}).get(check_name(args.name, "script name"))
    if info is None:
        raise SystemExit("Refused: not a registered script.")
    meta = read_json(folder / "env.json", {})
    env = {**os.environ, **meta.get("vars", {}), "VAULT_PROJECT": args.project, "VAULT_ENV": args.env}
    path = str(folder / info["file"])
    if args.inline:
        base = list(RUNNERS[info["runner"]]) + (["-File"] if info["runner"] == "pwsh" else [])
        sys.exit(subprocess.run(base + [path], env=env, cwd=folder).returncode)
    marker = Path(tempfile.gettempdir()) / f"vault-done-{os.getpid()}.txt" if args.notify and info["runner"] == "pwsh" else None
    command = build_run_command(info["runner"], path, marker)
    started = time.time()
    process = subprocess.Popen(command, env=env, cwd=folder, creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))
    label = f"{args.project}/{args.env}/{args.name}"
    print(f"started {label} in a new window")
    if not args.notify:
        return
    code = wait_for_finish(process, marker)
    if marker is not None:
        marker.unlink(missing_ok=True)
    notify_finished(label, code, time.time() - started)


def build_parser():
    """Define the command line."""
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    env = sub.add_parser("add-env")
    env.add_argument("project"), env.add_argument("env")
    env.add_argument("--url"), env.add_argument("--notes"), env.add_argument("--var", action="append")
    script = sub.add_parser("add-script")
    script.add_argument("project"), script.add_argument("env"), script.add_argument("name")
    script.add_argument("--file", required=True), script.add_argument("--desc", default="")
    script.add_argument("--tags", default=""), script.add_argument("--risk", choices=RISKS, default="modifies")
    script.add_argument("--autorun", action="store_true", help="run from a dictionary click without the confirm box (harmless scripts only)")
    script.add_argument("--runner", choices=list(RUNNERS))
    listing = sub.add_parser("list")
    listing.add_argument("project", nargs="?"), listing.add_argument("env", nargs="?")
    move = sub.add_parser("move-script")
    move.add_argument("project"), move.add_argument("env"), move.add_argument("name")
    move.add_argument("--to-env", required=True), move.add_argument("--to-project")
    remove = sub.add_parser("remove-script")
    remove.add_argument("project"), remove.add_argument("env"), remove.add_argument("name")
    edit = sub.add_parser("edit-script")
    edit.add_argument("project"), edit.add_argument("env"), edit.add_argument("name")
    edit.add_argument("--desc"), edit.add_argument("--tags"), edit.add_argument("--risk", choices=RISKS)
    edit.add_argument("--autorun", choices=["yes", "no"])
    edit.add_argument("--file", help="replace the script file")
    for command in ("remove-env", "remove-project"):
        removal = sub.add_parser(command)
        removal.add_argument("project")
        if command == "remove-env":
            removal.add_argument("env")
        else:
            removal.set_defaults(env=None)
        removal.add_argument("--yes", action="store_true", help="confirm; otherwise only previews")
    run = sub.add_parser("run")
    run.add_argument("project"), run.add_argument("env"), run.add_argument("name")
    run.add_argument("--inline", action="store_true", help="run in this console and wait")
    run.add_argument("--notify", action="store_true", help="wait for the script to finish, then show a Windows notification")
    sub.add_parser("export-index")
    return parser


HANDLERS = {
    "add-env": cmd_add_env, "add-script": cmd_add_script, "list": cmd_list, "move-script": cmd_move,
    "remove-script": cmd_remove, "edit-script": cmd_edit, "remove-env": cmd_remove_container,
    "remove-project": cmd_remove_container, "run": cmd_run, "export-index": lambda _args: (export_index(), print("index written")),
}


def main():
    """Dispatch the chosen command."""
    ROOT.mkdir(parents=True, exist_ok=True)
    args = build_parser().parse_args()
    HANDLERS[args.command](args)


if __name__ == "__main__":
    main()
