"""Manage project dictionaries and rebuild the single-file searchable page.

Commands:
  refresh <project> [--src PATH ...]   re-extract entities (saves --src on first use), rebuild page
  import-wiki <project> --dir PATH     load a generated wiki (markdown tree) into the project, rebuild page
  build                                rebuild the page from the data already on disk
  add-rule <project> --title T --text X [--entities A,B] [--source S]
  add-link <project> --title T --url U [--note N]
  init-content <project>               create the central content folder and move the existing wiki into it
  content-done <project>               record that the content was refreshed (commit of the source) and rebuild the page
  publish <project> [--repo PATH]      write the dictionary into <repo>/dictionary/ (shared copy + INDEX.md for /pd)
  pickup <project> --repo PATH         load <repo>/dictionary/ into the local data, no extraction needed
  lookup <project> <Entity>            print one entity: fields, links to, linked from
After the first publish, refresh, import-wiki, content-done, add-rule and add-link republish the repo folder automatically.

The central content folder is ~/.claude/project-dictionary/content/<project>/: wiki/ (markdown pages the page reads on
every build), UPDATE.md (the brief the page's Update button hands to a Claude session) and manifest.json.

Data lives in ~/.claude/project-dictionary/<project>/ (entities.json and wiki.json are generated and may be
overwritten; rules.json and links.json are curated and never touched by refresh or import-wiki).
The page also embeds the script vault catalogue (~/.claude/script-vault/index.json) and the navigation rules,
copied through a field whitelist so a password can never reach the page.
"""
import argparse
import io
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
from datetime import datetime
from pathlib import Path

import repo_dictionary
from dict_io import read_json, write_json
from extract_entities import scan
from extract_jobs import scan_jobs
from extract_reflists import scan_reflists

CLAUDE_DIR = Path.home() / ".claude"
DATA_ROOT = CLAUDE_DIR / "project-dictionary"
VAULT_INDEX = CLAUDE_DIR / "script-vault" / "index.json"
NAV_SAFE_FIELDS = ("label", "site", "loginUrl", "username", "role", "page", "scope", "accessMode", "priority")
TEMPLATE = Path(__file__).resolve().parent.parent / "template.html"
OUTPUT = DATA_ROOT / "dictionary.html"
DATA_MARKER = "/*__DATA__*/null"
PROJECT_FILE = "project.json"
ENTITIES_FILE = "entities.json"
RULES_FILE = "rules.json"
LINKS_FILE = "links.json"
WIKI_FILE = "wiki.json"
REFLISTS_FILE = "reflists.json"
JOBS_FILE = "jobs.json"
CONTENT_ROOT = DATA_ROOT / "content"
CONTENT_WIKI = "wiki"
MANIFEST_FILE = "manifest.json"
BRIEF_FILE = "UPDATE.md"


def sync_repo(name):
    """Keep the repo's dictionary/ folder current: republish after a change when the project already has one."""
    config = read_json(DATA_ROOT / name / PROJECT_FILE, {})
    root = repo_dictionary.repo_root(config)
    if root and (Path(root) / repo_dictionary.REPO_FOLDER).is_dir():
        repo_dictionary.publish(name, DATA_ROOT / name, CONTENT_ROOT / name / CONTENT_WIKI, project_head(config), root)


def load_projects():
    """Load every project folder into one dictionary keyed by project name."""
    projects = {}
    for folder in sorted(p for p in DATA_ROOT.iterdir() if p.is_dir() and not p.name.startswith(".") and p != CONTENT_ROOT):
        projects[folder.name] = {
            "config": read_json(folder / PROJECT_FILE, {}),
            "entities": read_json(folder / ENTITIES_FILE, []),
            "rules": read_json(folder / RULES_FILE, []),
            "links": read_json(folder / LINKS_FILE, []),
            "wiki": load_wiki(folder),
            "reflists": read_json(folder / REFLISTS_FILE, []),
            "jobs": read_json(folder / JOBS_FILE, []),
        }
    return projects


def load_wiki(folder):
    """Wiki pages for a project: the central content folder when it holds markdown, else the legacy wiki.json."""
    root = CONTENT_ROOT / folder.name / CONTENT_WIKI
    paths = sorted(root.rglob("*.md")) if root.is_dir() else []
    return [wiki_page(root, path) for path in paths] if paths else read_json(folder / WIKI_FILE, [])


def find_navigation_vault():
    """The navigation vault: NAVIGATION_VAULT when set, else the file in ~/.claude/navigation, else one left in the navigation skill folder (personal or newest plugin install)."""
    override = os.environ.get("NAVIGATION_VAULT")
    if override:
        return Path(override)
    installed = sorted((CLAUDE_DIR / "plugins" / "cache").glob("*/*/*/skills/navigation"), key=lambda p: p.stat().st_mtime, reverse=True)
    folders = [CLAUDE_DIR / "navigation", CLAUDE_DIR / "skills" / "navigation", *installed]
    return next((vault for folder in folders for vault in sorted(folder.glob("*.local.json"))), None)


def load_navigation():
    """Return navigation rules with ONLY whitelisted fields; the password field is never copied."""
    vault = find_navigation_vault()
    data = read_json(vault, {}) if vault else {}
    rules = []
    for name, rule in data.get("rules", {}).items():
        rules.append({"name": name, **{field: rule.get(field, "") for field in NAV_SAFE_FIELDS}})
    return sorted(rules, key=lambda rule: rule["priority"] if isinstance(rule["priority"], int) else 100)


def build_page():
    """Embed all data into the HTML template and write dictionary.html."""
    data = {
        "projects": load_projects(),
        "vault": read_json(VAULT_INDEX, {"vaultCommand": "", "projects": {}}),
        "navigation": load_navigation(),
    }
    payload = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    html = TEMPLATE.read_text(encoding="utf-8").replace(DATA_MARKER, payload)
    OUTPUT.write_text(html, encoding="utf-8")
    print(f"page -> {OUTPUT}")


def ensure_project_files(folder):
    """Create the curated files so a new project folder is complete."""
    for curated in (RULES_FILE, LINKS_FILE):
        if not (folder / curated).exists():
            write_json(folder / curated, [])


def export_git(spec, target):
    """Export one folder of a git ref (read-only, no checkout, no fetch) into target; return its path."""
    result = subprocess.run(["git", "-C", spec["repo"], "archive", "--format=tar", spec["ref"], spec["subdir"]],
                            capture_output=True, check=False)
    if result.returncode != 0:
        raise SystemExit(f"git archive failed: {result.stderr.decode(errors='replace').strip()}")
    with tarfile.open(fileobj=io.BytesIO(result.stdout)) as archive:
        archive.extractall(target, filter="data")
    return Path(target) / spec["subdir"]


def read_entities(config):
    """Scan the project's source: a git ref when configured, otherwise the saved folders."""
    if config.get("git"):
        with tempfile.TemporaryDirectory() as temp:
            return scan_sources([export_git(config["git"], temp)])
    return scan_sources(config["src"])


def scan_sources(roots):
    """Scan source roots for entities, reference lists and background jobs (jobs need the entity names)."""
    entities = scan(roots)
    return entities, scan_reflists(roots), scan_jobs(roots, {entity["name"] for entity in entities})


def refresh(name, sources, git=None):
    """Re-extract entities for a project (remembering its source) and rebuild the page."""
    folder = DATA_ROOT / name
    config = read_json(folder / PROJECT_FILE, {})
    if git:
        config["git"] = git
    if sources:
        config["src"] = [str(Path(s).resolve()) for s in sources]
    if not config.get("src") and not config.get("git"):
        raise SystemExit("No source saved for this project; pass --src PATH or --git REPO --ref REF.")
    entities, reflists, jobs = read_entities(config)
    config["refreshed"] = datetime.now().strftime("%Y-%m-%d %H:%M")
    write_json(folder / PROJECT_FILE, config)
    write_json(folder / ENTITIES_FILE, entities)
    write_json(folder / REFLISTS_FILE, reflists)
    write_json(folder / JOBS_FILE, jobs)
    ensure_project_files(folder)
    print(f"{name}: {len(entities)} entities, {len(reflists)} reference lists, {len(jobs)} background items" + (f" from {config['git']['ref']}" if config.get("git") else ""))
    build_page()
    sync_repo(name)


def wiki_page(root, path):
    """Turn one markdown file of a generated wiki into a page record."""
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    relative = path.relative_to(root).with_suffix("").as_posix()
    heading = re.search(r"^#\s+(.+)$", text, flags=re.M)
    first = relative.split("/")[0]
    section = re.sub(r"^\d+[-\s]*", "", first).replace("-", " ") if "/" in relative else "Home"
    return {"path": relative, "section": section, "title": heading.group(1).strip() if heading else path.stem, "text": text}


BACKUPS_KEPT = 5


def backup_wiki(folder):
    """Copy the current wiki.json to <project>/.backups/ before it is replaced; keep the newest few."""
    current = folder / WIKI_FILE
    if not current.exists():
        return
    target = folder / ".backups"
    target.mkdir(exist_ok=True)
    shutil.copyfile(current, target / f"wiki-{datetime.now():%Y%m%d%H%M%S}.json")
    for old in sorted(target.glob("wiki-*.json"))[:-BACKUPS_KEPT]:
        old.unlink()


def import_wiki(name, directory):
    """Load every .md under a wiki folder into wiki.json for the project and rebuild the page."""
    root = Path(directory).resolve()
    pages = [wiki_page(root, path) for path in sorted(root.rglob("*.md"))]
    if not pages:
        raise SystemExit(f"No markdown files under {root}")
    folder = DATA_ROOT / name
    backup_wiki(folder)
    write_json(folder / WIKI_FILE, pages)
    copy_into_content(name, root)
    config = read_json(folder / PROJECT_FILE, {})
    config["wikiImported"] = datetime.now().strftime("%Y-%m-%d %H:%M")
    config["wikiSource"] = root.name
    write_json(folder / PROJECT_FILE, config)
    ensure_project_files(folder)
    print(f"{name}: {len(pages)} wiki pages")
    build_page()
    sync_repo(name)


def copy_into_content(name, source):
    """Replace content/<project>/wiki with a copy of a wiki markdown tree (the old pages stay in the wiki.json backups)."""
    target = CONTENT_ROOT / name / CONTENT_WIKI
    if target.exists() and target.resolve() != Path(source).resolve():
        shutil.rmtree(target)
    if not target.exists():
        shutil.copytree(source, target)


def project_head(config):
    """Short commit id of the project source (the git spec ref, or the checkout holding the first src path); empty if unknown."""
    git = config.get("git")
    start = git["repo"] if git else (config.get("src") or [""])[0]
    if not start or not Path(start).is_dir():
        return ""
    ref = git["ref"] if git else "HEAD"
    result = subprocess.run(["git", "-C", start, "rev-parse", "--short", ref], capture_output=True, text=True, check=False)
    return result.stdout.strip() if result.returncode == 0 else ""


UPDATE_BRIEF = """# Update brief: {name}

You are refreshing the project dictionary content for **{name}**. The page reads this folder, so what you write here is what the user sees.

## Sources to reread
{sources}

## What to do
1. Read `manifest.json` here: `sourceHead` is the commit the content was last written against. Run `git diff --stat <sourceHead>..<current>` on the source
   and reread only what changed (entities, application services, workflows, migrations, permissions). If nothing relevant changed, say so and stop.
2. Compare with the pages under `wiki/`. Edit a page only when the code disagrees with it or it is missing something that matters. Do not rewrite pages for style.
3. Page rules: markdown, numbered section folders with a `.order` file in each, headings from `##`, ADO links as `[text](/path)`, `:::mermaid` for diagrams.
   Never write passwords, tokens, connection strings or keys; name a secret, never quote it.
4. Business rules that are settled go to the Rules tab: `python build_dictionary.py add-rule {name} --title ... --text ... --entities A,B --source <file or work item>`.
5. Finish with `python build_dictionary.py refresh {name}` (entities, reference lists, jobs) and then `python build_dictionary.py content-done {name}`.
   Both live in `{scripts}`.
6. Report in five lines: what changed, which pages you touched, what you left alone and why.

Do not commit, push or edit the source repo. Write only inside this content folder and through the commands above.
"""


def init_content(name):
    """Create content/<project>/ with the update brief, a manifest and the wiki moved out of wiki.json."""
    folder = DATA_ROOT / name
    if not folder.is_dir():
        raise SystemExit(f"Unknown project '{name}'.")
    config = read_json(folder / PROJECT_FILE, {})
    root = CONTENT_ROOT / name
    wiki_root = root / CONTENT_WIKI
    wiki_root.mkdir(parents=True, exist_ok=True)
    if not any(wiki_root.rglob("*.md")):
        for page in read_json(folder / WIKI_FILE, []):
            target = wiki_root / f"{page['path']}.md"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(page["text"], encoding="utf-8")
    if config.get("git"):
        sources = [f"- git ref `{config['git']['ref']}` of `{config['git']['repo']}` (read with `git show` / `git archive`, no checkout)"]
    else:
        sources = [f"- `{path}`" for path in config.get("src", [])]
    if not (root / BRIEF_FILE).exists():
        (root / BRIEF_FILE).write_text(UPDATE_BRIEF.format(name=name, sources="\n".join(sources) or "- (none saved)", scripts=Path(__file__).resolve().parent), encoding="utf-8")
    if not (root / MANIFEST_FILE).exists():
        write_json(root / MANIFEST_FILE, {"project": name, "updated": "", "sourceHead": project_head(config)})
    print(f"{name}: content folder {root} ({len(list(wiki_root.rglob('*.md')))} wiki pages)")
    build_page()


def content_done(name):
    """Stamp the manifest and project.json after a content update, then rebuild the page."""
    folder = DATA_ROOT / name
    config = read_json(folder / PROJECT_FILE, {})
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    manifest = read_json(CONTENT_ROOT / name / MANIFEST_FILE, {"project": name})
    manifest.update({"updated": stamp, "sourceHead": project_head(config)})
    write_json(CONTENT_ROOT / name / MANIFEST_FILE, manifest)
    config["contentUpdated"] = stamp
    config["contentHead"] = manifest["sourceHead"]
    write_json(folder / PROJECT_FILE, config)
    print(f"{name}: content stamped {stamp} at {manifest['sourceHead'] or 'unknown head'}")
    build_page()
    sync_repo(name)


def list_projects():
    """Print each project with its entity, rule and wiki counts and when it was last refreshed."""
    for name, project in load_projects().items():
        config = project["config"]
        print(f"{name}: {len(project['entities'])} entities, {len(project['rules'])} rules, "
              f"{len(project['wiki'])} wiki pages, refreshed {config.get('refreshed', 'never')}")


def remove_project(name, confirmed):
    """Move a project's dictionary data to .trash (source code and the vault are untouched)."""
    folder = DATA_ROOT / name
    if not folder.is_dir() or name.startswith("."):
        raise SystemExit(f"No such project: {name}")
    if not confirmed:
        print(f"Would remove the dictionary data of '{name}' (code and script vault stay). Re-run with --yes.")
        return
    target = DATA_ROOT / ".trash" / f"{datetime.now():%Y%m%d%H%M%S}-{name}"
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(folder), str(target))
    print(f"removed {name}; kept a copy in {target}")
    build_page()


def append_item(name, file_name, item):
    """Append one curated item (rule or link) to a project file and rebuild the page."""
    path = DATA_ROOT / name / file_name
    items = read_json(path, [])
    items.append(item)
    write_json(path, items)
    build_page()
    sync_repo(name)


def parse_args():
    """Define the command line."""
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    refresh_cmd = sub.add_parser("refresh")
    refresh_cmd.add_argument("project")
    refresh_cmd.add_argument("--src", nargs="*")
    wiki_cmd = sub.add_parser("import-wiki")
    wiki_cmd.add_argument("project")
    wiki_cmd.add_argument("--dir", required=True)
    sub.add_parser("build")
    sub.add_parser("list-projects")
    add_cmd = sub.add_parser("add-project")
    add_cmd.add_argument("project")
    add_cmd.add_argument("--src", nargs="+")
    add_cmd.add_argument("--git", help="repo folder to read from a git ref instead of a checkout")
    add_cmd.add_argument("--ref", default="main", help="branch or ref for --git (default main)")
    add_cmd.add_argument("--subdir", default="backend/src", help="folder inside the repo for --git")
    remove_cmd = sub.add_parser("remove-project")
    remove_cmd.add_argument("project")
    remove_cmd.add_argument("--yes", action="store_true")
    rule = sub.add_parser("add-rule")
    rule.add_argument("project")
    rule.add_argument("--title", required=True)
    rule.add_argument("--text", required=True)
    rule.add_argument("--entities", default="")
    rule.add_argument("--source", default="")
    for command in ("init-content", "content-done"):
        sub.add_parser(command).add_argument("project")
    publish_cmd = sub.add_parser("publish")
    publish_cmd.add_argument("project")
    publish_cmd.add_argument("--repo", help="repo folder; default is the git top-level of the project source")
    pickup_cmd = sub.add_parser("pickup")
    pickup_cmd.add_argument("project")
    pickup_cmd.add_argument("--repo", required=True)
    lookup_cmd = sub.add_parser("lookup")
    lookup_cmd.add_argument("project")
    lookup_cmd.add_argument("entity")
    link = sub.add_parser("add-link")
    link.add_argument("project")
    link.add_argument("--title", required=True)
    link.add_argument("--url", required=True)
    link.add_argument("--note", default="")
    return parser.parse_args()


def run_repo_command(args):
    """Handle publish, pickup and lookup (the repo-folder commands)."""
    folder = DATA_ROOT / args.project
    wiki = CONTENT_ROOT / args.project / CONTENT_WIKI
    if args.command == "lookup":
        repo_dictionary.lookup(folder, args.entity)
    elif args.command == "pickup":
        repo_dictionary.pickup(args.project, folder, wiki, args.repo)
        build_page()
    else:
        config = read_json(folder / PROJECT_FILE, {})
        repo_dictionary.publish(args.project, folder, wiki, project_head(config), args.repo)


def main():
    """Dispatch the chosen command."""
    args = parse_args()
    DATA_ROOT.mkdir(parents=True, exist_ok=True)
    if args.command == "add-project":
        spec = {"repo": str(Path(args.git).resolve()), "ref": args.ref, "subdir": args.subdir} if args.git else None
        if not spec and not args.src:
            raise SystemExit("add-project needs --src PATH or --git REPO.")
        refresh(args.project, args.src, spec)
    elif args.command == "refresh":
        refresh(args.project, args.src)
    elif args.command == "list-projects":
        list_projects()
    elif args.command == "remove-project":
        remove_project(args.project, args.yes)
    elif args.command == "import-wiki":
        import_wiki(args.project, args.dir)
    elif args.command == "build":
        build_page()
    elif args.command == "init-content":
        init_content(args.project)
    elif args.command == "content-done":
        content_done(args.project)
    elif args.command in ("publish", "pickup", "lookup"):
        run_repo_command(args)
    elif args.command == "add-rule":
        entities = [e.strip() for e in args.entities.split(",") if e.strip()]
        append_item(args.project, RULES_FILE, {
            "title": args.title, "text": args.text, "entities": entities, "source": args.source,
            "added": datetime.now().strftime("%Y-%m-%d"),
        })
    elif args.command == "add-link":
        append_item(args.project, LINKS_FILE, {"title": args.title, "url": args.url, "note": args.note})


if __name__ == "__main__":
    main()
