"""Manage navigation rules. Claude may run every command except set-password, which the user runs.

Commands:
  add-rule <name> --site URL --user U [--role R] [--page P] [--scope project/env] [--login-url URL]
           [--mode read-only|read-write] [--priority N]      create a rule (password left empty)
  edit-rule <name> [same options]                             change fields of a rule (never the password)
  remove-rule <name> [--yes]                                  without --yes only previews
  promote <candidate> [same options]                          turn a candidate into an approved rule
  set-password <name> [--stdin]                               hidden prompt, nothing is printed; --stdin reads it from a pipe,
                                                              only when the user explicitly told Claude to store it
  list                                                        masked list (passwords never shown)

Every write keeps the previous vault beside it with a .previous suffix (local only, may hold passwords).
"""
import argparse
import getpass
import json
import shutil
import sys
from pathlib import Path

from masked_list import mask
from nav_paths import ensure_vault

VAULT = ensure_vault()
BACKUP = VAULT.with_name(VAULT.name + ".previous")
MODES = ("read-only", "read-write")
FIELD_FLAGS = {"site": "site", "user": "username", "role": "role", "page": "page", "scope": "scope",
               "login_url": "loginUrl", "mode": "accessMode", "priority": "priority"}
DEFAULT_MODE = "read-only"
DEFAULT_PRIORITY = 100


def load():
    """Read the vault (kept in memory only; never printed)."""
    return json.loads(VAULT.read_text(encoding="utf-8"))


def save(data):
    """Back up the current vault, then write the new one."""
    shutil.copyfile(VAULT, BACKUP)
    VAULT.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def apply_fields(rule, args):
    """Copy the supplied options onto a rule; the password is never touched here."""
    for flag, field in FIELD_FLAGS.items():
        value = getattr(args, flag, None)
        if value is not None:
            rule[field] = value
    return rule


def cmd_add(args):
    """Create a new approved rule with an empty password."""
    data = load()
    if args.name in data.setdefault("rules", {}):
        raise SystemExit(f"Rule '{args.name}' already exists; use edit-rule.")
    rule = {"site": "", "username": "", "password": "", "role": "", "page": "/", "accessMode": DEFAULT_MODE,
            "priority": DEFAULT_PRIORITY, "scope": ""}
    data["rules"][args.name] = apply_fields(rule, args)
    save(data)
    print(f"rule '{args.name}' added. Set its password yourself: python nav_rules.py set-password {args.name}")


def cmd_edit(args):
    """Change fields of an existing rule."""
    data = load()
    rule = data.get("rules", {}).get(args.name)
    if rule is None:
        raise SystemExit("No such rule.")
    apply_fields(rule, args)
    save(data)
    print(f"rule '{args.name}' updated")


def cmd_remove(args):
    """Delete a rule (preview unless --yes)."""
    data = load()
    if args.name not in data.get("rules", {}):
        raise SystemExit("No such rule.")
    if not args.yes:
        print(f"Would remove rule '{args.name}'. Re-run with --yes to confirm.")
        return
    del data["rules"][args.name]
    save(data)
    print(f"rule '{args.name}' removed (previous vault kept as {BACKUP.name})")


def cmd_promote(args):
    """Move a candidate into rules, keeping what it already had."""
    data = load()
    rule = data.get("candidates", {}).pop(args.name, None)
    if rule is None:
        raise SystemExit("No such candidate.")
    rule.setdefault("accessMode", DEFAULT_MODE)
    rule.setdefault("priority", DEFAULT_PRIORITY)
    data.setdefault("rules", {})[args.name] = apply_fields(rule, args)
    save(data)
    print(f"candidate '{args.name}' is now an approved rule")


def cmd_set_password(args):
    """Prompt for the password with hidden input and store it; prints nothing about it."""
    data = load()
    rule = data.get("rules", {}).get(args.name)
    if rule is None:
        raise SystemExit("No such rule.")
    if args.stdin:
        first = sys.stdin.readline().rstrip("\r\n")
        if not first:
            raise SystemExit("Empty password on stdin; nothing saved.")
    else:
        first = getpass.getpass(f"Password for {args.name}: ")
        if first != getpass.getpass("Type it again: "):
            raise SystemExit("The two entries differ; nothing saved.")
    rule["password"] = first
    save(data)
    print("saved")


def cmd_list(_args):
    """Masked list of rules and candidates."""
    data = load()
    for section in ("rules", "candidates"):
        for name, rule in data.get(section, {}).items():
            print(section[:-1], name, json.dumps(mask(rule), ensure_ascii=False))


def add_field_options(parser):
    """Attach the shared rule field options."""
    parser.add_argument("--site"), parser.add_argument("--user"), parser.add_argument("--role")
    parser.add_argument("--page"), parser.add_argument("--scope"), parser.add_argument("--login-url")
    parser.add_argument("--mode", choices=MODES), parser.add_argument("--priority", type=int)


def build_parser():
    """Define the command line."""
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("add-rule", "edit-rule", "promote"):
        command = sub.add_parser(name)
        command.add_argument("name")
        add_field_options(command)
    remove = sub.add_parser("remove-rule")
    remove.add_argument("name"), remove.add_argument("--yes", action="store_true")
    set_password = sub.add_parser("set-password")
    set_password.add_argument("name")
    set_password.add_argument("--stdin", action="store_true", help="read the password from stdin (no prompt)")
    sub.add_parser("list")
    return parser


HANDLERS = {"add-rule": cmd_add, "edit-rule": cmd_edit, "remove-rule": cmd_remove, "promote": cmd_promote,
            "set-password": cmd_set_password, "list": cmd_list}


def main(argv):
    """Dispatch the chosen command."""
    args = build_parser().parse_args(argv[1:])
    HANDLERS[args.command](args)


if __name__ == "__main__":
    main(sys.argv)
