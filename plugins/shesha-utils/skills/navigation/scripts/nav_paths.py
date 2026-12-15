"""Where the navigation vault lives: a local file next to the scripts in the skill folder (never uploaded or committed)."""
import json
import os
from pathlib import Path

SKILL_DIR = Path(__file__).resolve().parent.parent
DEFAULT_NAME = "vault.local.json"
OVERRIDE_VAR = "NAVIGATION_VAULT"
EMPTY_VAULT = {"schema": 2, "rules": {}, "candidates": {}}


def vault_path():
    """The vault file: NAVIGATION_VAULT when set, else the first *.local.json in the skill folder, else the default name."""
    override = os.environ.get(OVERRIDE_VAR)
    if override:
        return Path(override)
    existing = sorted(SKILL_DIR.glob("*.local.json"))
    return existing[0] if existing else SKILL_DIR / DEFAULT_NAME


def ensure_vault():
    """Create an empty schema-2 vault when none exists yet (first use on a new machine); return its path."""
    path = vault_path()
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(EMPTY_VAULT, indent=2), encoding="utf-8")
    return path
