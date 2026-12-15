"""Masked reader: list navigation rules and candidates with the password replaced by ***set*** / ***empty***.

This is the only sanctioned way for Claude to look at the vault. Usage: python masked_list.py [scope-prefix]
"""
import json
import sys
from nav_paths import vault_path

VAULT = vault_path()
SECRET_FIELD = "password"


def mask(rule):
    """Return a copy of a rule with the password replaced by a presence marker."""
    return {key: (("***set***" if value else "***empty***") if key == SECRET_FIELD else value) for key, value in rule.items()}


def main(argv):
    """Print rules (sorted by priority) and candidates, optionally filtered by scope prefix."""
    if not VAULT.exists():
        print("no navigation vault yet; add a rule with nav_rules.py add-rule")
        return
    data = json.loads(VAULT.read_text(encoding="utf-8"))
    prefix = argv[1] if len(argv) > 1 else ""
    rules = sorted(data.get("rules", {}).items(), key=lambda item: item[1].get("priority", 100))
    for name, rule in rules:
        if rule.get("scope", "").startswith(prefix):
            print("rule", name, json.dumps(mask(rule), ensure_ascii=False))
    for name, rule in data.get("candidates", {}).items():
        print("candidate", name, json.dumps(mask(rule), ensure_ascii=False))


if __name__ == "__main__":
    main(sys.argv)
