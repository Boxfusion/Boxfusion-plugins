"""Extract Shesha reference lists (enums marked [ReferenceList(...)]) from C# source.

Handles both styles: [ReferenceList("Module", "Name")] and [ReferenceList("Name")], items labelled by
[Description("x")] or [Display(Name = "x")] (also inline on the same line as the member).
Each list records module, name, summary, source file and items (name, numeric value, display label and doc).
Which entity fields use a list is worked out by the page from the field types, so nothing is duplicated here.
"""
import re
from pathlib import Path

SKIP_DIRS = {"obj", "bin", "node_modules", "Migrations", ".git"}
ENUM_RE = re.compile(
    r'((?:[ \t]*///[^\n]*\n)*)[ \t]*\[ReferenceList\(\s*"([^"]+)"(?:\s*,\s*"([^"]+)")?[^)\n]*\)\]\s*(?:\[[^\]\n]*\]\s*)*'
    r"public\s+enum\s+(\w+)\s*(?::\s*\w+)?\s*\{([^}]*)\}"
)
LABEL_RE = re.compile(r'(?:Description\(\s*"([^"]*)"|Display\(\s*Name\s*=\s*"([^"]*)")')
ITEM_RE = re.compile(r"(\w+)\s*=\s*(-?\d+)\s*,?\s*(?://.*)?$")
TAG_RE = re.compile(r"<[^>]+>")


def clean_doc(lines):
    """Turn /// lines into one plain sentence."""
    text = " ".join(line.strip().lstrip("/").strip() for line in lines)
    return re.sub(r"\s+", " ", TAG_RE.sub("", text).replace("&amp;", "&")).strip()


def parse_items(body):
    """Read the enum members: name, value, display label and /// doc (one-line or multi-line)."""
    items, docs, label = [], [], ""
    for line in body.splitlines():
        stripped = line.strip()
        if stripped.startswith("///"):
            docs.append(stripped)
            continue
        found = LABEL_RE.search(stripped)
        if found:
            label = found.group(1) or found.group(2) or label
        item = ITEM_RE.search(stripped)
        if item:
            items.append({"name": item.group(1), "value": int(item.group(2)), "label": label or item.group(1), "doc": clean_doc(docs)})
            docs, label = [], ""
    return items


def parse_file(path):
    """Return the reference lists declared in one C# file."""
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    lists = []
    for match in ENUM_RE.finditer(text):
        doc_block, first, second, enum_name, body = match.groups()
        lists.append({
            "name": enum_name, "module": first if second else "", "listName": second or first,
            "summary": clean_doc(doc_block.splitlines()), "file": path.name, "items": parse_items(body),
        })
    return lists


def scan_reflists(roots):
    """Scan the source roots and return the reference lists sorted by enum name."""
    found = {}
    for root in roots:
        for path in Path(root).rglob("*.cs"):
            if SKIP_DIRS.intersection(path.parts):
                continue
            for reflist in parse_file(path):
                found[reflist["name"]] = reflist
    return sorted(found.values(), key=lambda reflist: reflist["name"])
