"""Launch a Claude session that rereads a project's repo and refreshes its dictionary content.

Run from the script vault (the page's "Update content" button): VAULT_PROJECT names the project.
The session works from ~/.claude/project-dictionary/content/<project>/UPDATE.md, may read the project's source, and may
write only to that content folder. When the session ends the dictionary window is reopened with the new content.
Set UPDATE_NO_OPEN=1 to skip reopening.
"""
import json
import os
import subprocess
import sys
from pathlib import Path

CLAUDE_DIR = Path.home() / ".claude"
DATA_ROOT = CLAUDE_DIR / "project-dictionary"
SKILL_NAME = "project-dictionary"


def find_skill_scripts():
    """Folder holding build_dictionary.py: next to this file, the personal skills folder, or the newest plugin install."""
    here = Path(__file__).resolve().parent
    installed = sorted((CLAUDE_DIR / "plugins" / "cache").glob(f"*/*/*/skills/{SKILL_NAME}/scripts"), key=lambda p: p.stat().st_mtime, reverse=True)
    candidates = [here, CLAUDE_DIR / "skills" / SKILL_NAME / "scripts", *installed]
    found = next((p for p in candidates if (p / "build_dictionary.py").exists()), None)
    if not found:
        raise SystemExit("The project-dictionary skill scripts were not found.")
    return found


SKILL_SCRIPTS = find_skill_scripts()
BUILD = SKILL_SCRIPTS / "build_dictionary.py"
OPEN = SKILL_SCRIPTS / "open_dictionary.ps1"
PERMISSION_MODE = "acceptEdits"


def read_json(path):
    """Read a JSON file, or an empty dict when it is missing."""
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def source_folders(config):
    """Folders the session may read: the saved source paths, or the repo of a git-ref project."""
    git = config.get("git")
    return [git["repo"]] if git else list(config.get("src", []))


def build_prompt(project, brief):
    """The first message of the session: follow the brief for this project, nothing else."""
    return (f"Update the project dictionary content for '{project}'. Read {brief} and follow it exactly. "
            "Reread only what changed in the repo since the manifest's sourceHead, edit only the content folder, and finish with the two commands the brief names.")


def main():
    """Start the session (blocking, in this console), then reopen the dictionary."""
    project = os.environ.get("VAULT_PROJECT", "")
    root = DATA_ROOT / "content" / project
    brief = root / "UPDATE.md"
    if not project or not brief.exists():
        sys.exit(f"No content folder for '{project}'. Run: python build_dictionary.py init-content {project}")
    config = read_json(DATA_ROOT / project / "project.json")
    command = ["claude", "--permission-mode", PERMISSION_MODE, "--add-dir", str(DATA_ROOT)]
    for folder in source_folders(config):
        command += ["--add-dir", folder]
    command.append(build_prompt(project, brief))
    print(f"Starting Claude for '{project}' (content folder {root}) ...")
    subprocess.run(command, cwd=root, check=False)
    if os.environ.get("UPDATE_NO_OPEN") != "1":
        subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(OPEN)], check=False)


if __name__ == "__main__":
    main()
