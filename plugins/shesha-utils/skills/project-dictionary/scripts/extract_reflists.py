"""Extract Shesha reference lists (enums marked [ReferenceList(...)]) from C# source.

Handles both styles: [ReferenceList("Module", "Name")] and [ReferenceList("Name")], items labelled by
[Description("x")] or [Display(Name = "x")] (also inline on the same line as the member).
Each list records module, name, summary, source file and items (name, numeric value, display label and doc).
Which entity fields use a list is worked out by the page from the field types, so nothing is duplicated here.
"""
import ast
import operator
import re
from pathlib import Path

SKIP_DIRS = {"obj", "bin", "node_modules", "Migrations", ".git"}
ENUM_RE = re.compile(
    r'((?:[ \t]*///[^\n]*\n)*)[ \t]*\[ReferenceList\(\s*"([^"]+)"(?:\s*,\s*"([^"]+)")?[^)\n]*\)\]\s*(?:\[[^\]\n]*\]\s*)*'
    r"public\s+enum\s+(\w+)\s*(?::\s*\w+)?\s*\{([^}]*)\}"
)
LABEL_RE = re.compile(r'(?:Description\(\s*"([^"]*)"|Display\(\s*Name\s*=\s*"([^"]*)")')
ATTR_RE = re.compile(r"\[[^\]]*\]")
MEMBER_RE = re.compile(r"^(\w+)\s*(?:=\s*([^,]+?))?\s*,?\s*(?://.*)?$")
FLAGS_RE = re.compile(r"\[\s*(?:System\.)?Flags\s*\]")
NUMBER_SUFFIX_RE = re.compile(r"(?<=[0-9])[uUlL]{1,2}(?![A-Za-z0-9_])")
ALLOWED_OPERATORS = {ast.LShift: operator.lshift, ast.RShift: operator.rshift, ast.BitOr: operator.or_,
                     ast.BitAnd: operator.and_, ast.BitXor: operator.xor, ast.Add: operator.add,
                     ast.Sub: operator.sub, ast.Mult: operator.mul}
TAG_RE = re.compile(r"<[^>]+>")
FLAGS_WINDOW = 120  # characters before the [ReferenceList] attribute searched for [Flags]


def clean_doc(lines):
    """Turn /// lines into one plain sentence."""
    text = " ".join(line.strip().lstrip("/").strip() for line in lines)
    return re.sub(r"\s+", " ", TAG_RE.sub("", text).replace("&amp;", "&")).strip()


def evaluate(expression, known):
    """Evaluate an enum value expression (decimal, hex, 1 << 3, A | B, ~A) using earlier members; None when it cannot be read."""
    try:
        tree = ast.parse(NUMBER_SUFFIX_RE.sub("", expression.strip()), mode="eval")
    except SyntaxError:
        return None

    def walk(node):
        if isinstance(node, ast.Constant) and isinstance(node.value, int):
            return node.value
        if isinstance(node, ast.Name) and node.id in known and known[node.id] is not None:
            return known[node.id]
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.Invert)):
            inner = walk(node.operand)
            return None if inner is None else (-inner if isinstance(node.op, ast.USub) else ~inner)
        if isinstance(node, ast.BinOp) and type(node.op) in ALLOWED_OPERATORS:
            left, right = walk(node.left), walk(node.right)
            return None if left is None or right is None else ALLOWED_OPERATORS[type(node.op)](left, right)
        return None

    return walk(tree.body)


def parse_items(body):
    """Read the enum members: name, value, display label and /// doc. Values may be implicit, hex, shifts or combined flags."""
    items, docs, label, known, previous = [], [], "", {}, -1
    for line in body.splitlines():
        stripped = line.strip()
        if stripped.startswith("///"):
            docs.append(stripped)
            continue
        found = LABEL_RE.search(stripped)
        if found:
            label = found.group(1) or found.group(2) or label
        member = MEMBER_RE.match(ATTR_RE.sub("", stripped).strip())
        if member:
            name, expression = member.groups()
            value = evaluate(expression, known) if expression else (None if previous is None else previous + 1)
            known[name], previous = value, value
            items.append({"name": name, "value": value, "label": label or name, "doc": clean_doc(docs)})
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
            "flags": bool(FLAGS_RE.search(text[max(0, match.start() - FLAGS_WINDOW):match.end()])),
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
