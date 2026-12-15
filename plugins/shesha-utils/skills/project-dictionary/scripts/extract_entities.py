"""Extract Shesha/ABP entities, fields and relationships from C# source into JSON.

Reads every .cs file under the given source roots, finds classes carrying an [Entity(...)]
attribute and records their summary, base class, properties and which other entities each
property points to. Output is deterministic so it can be regenerated at any time.
"""
import json
import re
import sys
from pathlib import Path

SKIP_DIRS = {"obj", "bin", "node_modules", "Migrations", ".git"}
PRIMITIVES = {
    "string", "int", "long", "short", "decimal", "double", "float", "bool", "byte", "char",
    "Guid", "DateTime", "DateTimeOffset", "TimeSpan", "object", "byte[]", "StoredFile",
}
COLLECTION_WRAPPERS = ("IList", "List", "ICollection", "IEnumerable", "HashSet", "ISet")

CLASS_RE = re.compile(
    r"((?:[ \t]*///.*\n)*)((?:[ \t]*(?:\[[^\]]*\]|//[^\n]*)\s*\n)*)[ \t]*public\s+(?:abstract\s+|sealed\s+|partial\s+)*"
    r"class\s+(\w+)(?:\s*:\s*([\w<>,\s\.]+?))?\s*\n"
)
PROP_RE = re.compile(
    r"^\s*(public|protected internal|private protected|protected|internal|private)\s+"
    r"((?:(?:virtual|override|abstract|required|new)\s+)*)([\w<>\[\],\.\?\s]+?)\s+(\w+)\s*\{\s*(.*)$"
)
ACCESSOR_RE = re.compile(r"\b(?:get|set|init)\b")
SETTER_RE = re.compile(r"(?:(private|protected|internal)\s+)?(set|init)\b")
ATTR_TOKEN_RE = re.compile(r"(\w+)\s*(?:\(((?:[^()]|\([^()]*\))*)\))?")
ENTITY_BASE_RE = re.compile(r"^(?:\w+\.)*\w*(?:Entity|AggregateRoot)(?:<[^>]*>)?$")
ENTITY_ATTR_RE = re.compile(r"[\[,]\s*Entity\b")
NON_INSTANCE =("static ", "const ", "readonly ")
LIMIT_RULES = (
    (re.compile(r"^(?:MaxLength|StringLength)\s*\(\s*(\d+)"), "max length {0}"),
    (re.compile(r"^MinLength\s*\(\s*(\d+)"), "min length {0}"),
    (re.compile(r"^StringLength\s*\(.*MinimumLength\s*=\s*(\d+)"), "min length {0}"),
    (re.compile(r"^Range\s*\(\s*([^,)]+)\s*,\s*([^,)]+)"), "range {0} to {1}"),
    (re.compile(r"^RegularExpression\s*\(\s*(.+?)\s*\)$"), "pattern {0}"),
)
FLAG_ATTRIBUTES = {
    "Required": "required", "Mandatory": "required", "ReadOnly": "read-only", "NotMapped": "not stored",
    "Audited": "audited", "DisableAuditing": "not audited", "JsonIgnore": "hidden from JSON",
    "EmailAddress": "email format", "Phone": "phone format", "Url": "url format", "SaveAsJson": "stored as JSON",
    "Encrypted": "encrypted", "Unique": "unique",
}
CLASS_FLAG_ATTRIBUTES = {"ImMutable": "read-only (no writes)", "Audited": "audited", "NotMapped": "not stored", "Immutable": "read-only (no writes)"}
TAG_RE = re.compile(r"<[^>]+>")


def clean_doc(lines):
    """Turn a block of /// lines into one plain-text sentence."""
    text = " ".join(line.strip().lstrip("/").strip() for line in lines)
    text = TAG_RE.sub("", text).replace("&amp;", "&")
    return re.sub(r"\s+", " ", text).strip()


def unwrap_type(raw):
    """Return (element type, is_collection, is_nullable) for a C# property type."""
    type_name = raw.strip()
    nullable = type_name.endswith("?")
    type_name = type_name.rstrip("?")
    is_collection = False
    for wrapper in COLLECTION_WRAPPERS:
        if type_name.startswith(f"{wrapper}<") and type_name.endswith(">"):
            type_name = type_name[len(wrapper) + 1:-1].strip()
            is_collection = True
            break
    return type_name.rstrip("?"), is_collection, nullable


def read_attributes(attr_text):
    """Return (limits, flags, names) found in the attribute text that precedes a member."""
    limits, flags, names = [], [], []
    for block in re.findall(r"\[([^\]]*(?:\([^)]*\)[^\]]*)*)\]", attr_text):
        for token in re.finditer(r"(?:^|,)\s*(\w+(?:\s*\((?:[^()]|\([^()]*\))*\))?)", block):
            call = token.group(1).strip()
            name = re.match(r"\w+", call).group(0)
            names.append(name)
            if name in FLAG_ATTRIBUTES:
                flags.append(FLAG_ATTRIBUTES[name])
            for rule, label in LIMIT_RULES:
                match = rule.match(call)
                if match:
                    limits.append(label.format(*match.groups()))
    return limits, flags, names


def describe_access(visibility, modifiers, rest):
    """Return the access flags for one property: hidden members, private setters, init-only, read-only."""
    flags = []
    if visibility != "public":
        flags.append(f"{visibility} property")
    if "required" in modifiers.split():
        flags.append("required")
    setter = SETTER_RE.search(rest)
    if setter is None:
        flags.append("get only")
    elif setter.group(2) == "init":
        flags.append("init only")
    elif setter.group(1):
        flags.append(f"{setter.group(1)} set")
    return flags


def unique(items):
    """Keep the first occurrence of each item, in order."""
    return list(dict.fromkeys(items))


def parse_properties(body):
    """Parse the properties of a class body with their /// docs, limits, flags and visibility."""
    props, doc_buffer, attr_buffer = [], [], []
    for line in body.splitlines():
        stripped = line.strip()
        if stripped.startswith("///"):
            doc_buffer.append(stripped)
            continue
        if stripped.startswith("["):
            attr_buffer.append(stripped)
            continue
        match = PROP_RE.match(line)
        if match and ACCESSOR_RE.search(match.group(5)):
            visibility, modifiers, raw_type, name, rest = match.groups()
            if raw_type.strip().startswith(NON_INSTANCE):
                doc_buffer, attr_buffer = [], []
                continue
            element, is_collection, nullable = unwrap_type(raw_type)
            limits, flags, names = read_attributes(" ".join(attr_buffer))
            props.append({
                "name": name, "type": element, "collection": is_collection,
                "nullable": nullable, "doc": clean_doc(doc_buffer),
                "limits": unique(limits), "flags": unique(flags + describe_access(visibility, modifiers, rest)),
                "attributes": unique(names),
            })
        doc_buffer, attr_buffer = [], []
    return props


def class_traits(attr_block):
    """Return the table name, flags and attribute names declared on an entity class."""
    names = unique(re.findall(r"\[\s*(\w+)", attr_block))
    table = re.search(r'Table\(\s*"([^"]+)"', attr_block)
    flags = unique(CLASS_FLAG_ATTRIBUTES[n] for n in names if n in CLASS_FLAG_ATTRIBUTES)
    if re.search(r"GenerateApplicationService\s*=\s*[\w.]*Disable", attr_block):
        flags.append("no generic CRUD endpoints")
    return (table.group(1) if table else ""), flags, names


def entity_kind(name, table, attributes):
    """Return 'view' for read-only projections over a database view, otherwise 'entity'."""
    is_view = table.lower().startswith("vw") or "ImMutable" in attributes or name.startswith(("Flattened", "FullFlattened"))
    return "view" if is_view else "entity"


def base_name(base):
    """The first base type of a class, without generic arguments (for example 'ContentItemBase')."""
    return re.sub(r"<.*$", "", (base or "").split(",")[0].strip())


def parse_file(path, known_bases=frozenset()):
    """Return the entity classes found in one C# file, including classes that inherit from an already known entity."""
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    matches = list(CLASS_RE.finditer(text))
    entities = []
    for index, match in enumerate(matches):
        doc_block, attr_block, name, base = match.groups()
        inherits_entity = base_name(base) in known_bases
        has_entity_attr = bool(ENTITY_ATTR_RE.search(attr_block))
        if not has_entity_attr and not inherits_entity and not ENTITY_BASE_RE.search((base or "").split(",")[0].strip()):
            continue
        end = matches[index + 1].start() if index + 1 < len(matches) else len(text)
        friendly = re.search(r'FriendlyName\s*=\s*"([^"]+)"', attr_block)
        table, class_flags, class_attributes = class_traits(attr_block)
        if (base or "").strip().startswith("JsonEntity"):
            class_flags = unique(class_flags + ["stored as JSON"])
        if not has_entity_attr:
            class_flags = unique(class_flags + ["no [Entity] attribute"])
        entities.append({
            "name": name,
            "friendlyName": friendly.group(1) if friendly else name,
            "base": (base or "").strip(),
            "summary": clean_doc(doc_block.splitlines()),
            "file": path.name, "table": table, "flags": class_flags, "attributes": class_attributes,
            "kind": entity_kind(name, table, class_attributes),
            "module": next((p for p in path.parts if p.endswith(".Domain")), ""),
            "properties": parse_properties(text[match.end():end]),
        })
    return entities


def classify(entities):
    """Mark each property as scalar / reflist / entity-link and build the link lists."""
    known = {entity["name"] for entity in entities}
    for entity in entities:
        entity["linksTo"] = []
        for prop in entity["properties"]:
            id_target = prop["name"][:-2] if prop["type"] == "Guid" and prop["name"].endswith("Id") else ""
            if prop["type"] in known:
                prop["kind"] = "entity"
                entity["linksTo"].append({"entity": prop["type"], "via": prop["name"], "many": prop["collection"]})
            elif id_target in known:
                prop["kind"] = "entity"
                prop["type"] = id_target
                entity["linksTo"].append({"entity": id_target, "via": f"{prop['name']} (id)", "many": False})
            elif prop["type"].startswith("RefList"):
                prop["kind"] = "reflist"
            elif prop["type"] in PRIMITIVES or prop["type"].lower() in PRIMITIVES:
                prop["kind"] = "scalar"
            else:
                prop["kind"] = "external"
    return entities


def scan(roots):
    """Scan the given source roots and return the classified entity list."""
    paths = [p for root in roots for p in Path(root).rglob("*.cs") if not SKIP_DIRS.intersection(p.parts)]
    entities = [entity for path in paths for entity in parse_file(path)]
    known = {entity["name"] for entity in entities}
    while True:  # follow inheritance: a class whose base is an entity found so far is an entity too
        found = [e for path in paths for e in parse_file(path, frozenset(known)) if e["name"] not in known]
        if not found:
            break
        entities.extend(found)
        known |= {entity["name"] for entity in found}
    unique = {entity["name"]: entity for entity in entities}
    return classify(sorted(unique.values(), key=lambda entity: entity["name"]))


def main(argv):
    """CLI: extract_entities.py <out.json> <src root> [<src root> ...]"""
    out_path, roots = Path(argv[1]), argv[2:]
    entities = scan(roots)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(entities, indent=1), encoding="utf-8")
    print(f"{len(entities)} entities -> {out_path}")


if __name__ == "__main__":
    main(sys.argv)
