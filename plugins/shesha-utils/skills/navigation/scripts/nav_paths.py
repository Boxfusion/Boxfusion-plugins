"""Where the navigation vault lives: a local file kept outside the repo and the plugin install, so it is never committed and survives updates."""
import json
import os
from pathlib import Path

SKILL_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path.home() / ".claude" / "navigation"
DEFAULT_NAME = "vault.local.json"
OVERRIDE_VAR = "NAVIGATION_VAULT"
EMPTY_VAULT = {"schema": 2, "rules": {}, "candidates": {}}


def vault_path():
    """The vault file: NAVIGATION_VAULT when set, else an existing *.local.json (user data folder first, then the
    skill folder for vaults made by earlier versions), else the default file in the user data folder."""
    override = os.environ.get(OVERRIDE_VAR)
    if override:
        return Path(override)
    for folder in (DATA_DIR, SKILL_DIR):
        existing = sorted(folder.glob("*.local.json"))
        if existing:
            return existing[0]
    return DATA_DIR / DEFAULT_NAME


def ensure_vault():
    """Create an empty schema-2 vault when none exists yet (first use on a new machine); return its path."""
    path = vault_path()
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(EMPTY_VAULT, indent=2), encoding="utf-8")
    return path
