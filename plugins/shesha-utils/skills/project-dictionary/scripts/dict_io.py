"""Small JSON helpers shared by the project dictionary scripts."""
import json


def read_json(path, default):
    """Read a JSON file, returning the default when it does not exist."""
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def write_json(path, value):
    """Write a value as pretty JSON, creating the folder when needed."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=1, ensure_ascii=False), encoding="utf-8")
