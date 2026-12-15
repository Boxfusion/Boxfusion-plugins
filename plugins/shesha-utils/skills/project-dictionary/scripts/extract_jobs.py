"""Extract background work from C# source: scheduled jobs, queued jobs and entity event handlers.

Three kinds of record, all linked to the entities they touch or are triggered by:
  scheduled      class marked [ScheduledJob(guid, mode, cron)]
  queued         method of an interface that BackgroundJob.Enqueue / Schedule / RecurringJob.AddOrUpdate calls (sync or async
                 lambda), or an ABP job class (BackgroundJob<TArgs>) queued with IBackgroundJobManager.EnqueueAsync
  event handler  class implementing IAsyncEventHandler<...> or IEventHandler<...> (entity-changed events included)
Triggers come from the call sites that enqueue a job (which class and method, and which entity events it listens to).
Reads text only; the masked copy of each file hides strings and comments so braces and names inside them are ignored.
"""
import re
from pathlib import Path

SKIP_DIRS = {"obj", "bin", "node_modules", "Migrations", ".git"}
ENQUEUE_RE = re.compile(
    r"(?:BackgroundJob|\w*[jJ]obClient|\w*[jJ]obManager|RecurringJob|\w*[rR]ecurringJob\w*)"
    r"\.(Enqueue|Schedule|AddOrUpdate)(?:Async)?<(I\w+)>\(\s*(?:\"[^\"]*\"\s*,\s*)?"
    r"(?:async\s+)?(?:\w+|\(\w*\))\s*=>\s*(?:await\s+)?\w+\.(\w+)\("
)
ABP_ENQUEUE_RE = re.compile(r"\w*[jJ]obManager\.EnqueueAsync\(\s*new\s+(\w+)")
ABP_JOB_RE = re.compile(r"\bI?(?:Async)?BackgroundJob<\s*(\w+)\s*>")
MODES = {"enqueue": "enqueue", "schedule": "schedule", "addorupdate": "recurring"}
SCHEDULED_RE = re.compile(r"\[ScheduledJob\(([^\]]*)\)\]")
CLASS_RE = re.compile(r"\bclass\s+(\w+)")
HANDLER_RE = re.compile(r"\bI(?:Async)?EventHandler<([\w<>, ]+)>(?=\s*(?:,|$))", re.M)
ENTITY_EVENT_RE = re.compile(r"EntityChangedEventData<\s*(\w+)\s*>")
CALL_RE = re.compile(r"\b_?(\w+)\.(\w+Async)\(")
STRING_RE = re.compile(r'"(?:[^"\\\n]|\\.)*"')
COMMENT_RE = re.compile(r"//[^\n]*")
TAG_RE = re.compile(r"<[^>]+>")
CRON_CHARS = re.compile(r"^[\d\*/,\- ]+$")


def mask(text):
    """Return text of the same length with string contents and // comments blanked out."""
    blank = lambda m: m.group(0)[0] + " " * (len(m.group(0)) - 2) + m.group(0)[-1] if m.group(0).startswith('"') else " " * len(m.group(0))
    return COMMENT_RE.sub(lambda m: " " * len(m.group(0)), STRING_RE.sub(blank, text))


def block_after(masked, index):
    """Return the text of the {...} block that starts at or after index (brace matched), or ''."""
    start = masked.find("{", index)
    if start < 0:
        return ""
    depth = 0
    for position in range(start, len(masked)):
        char = masked[position]
        depth += (char == "{") - (char == "}")
        if depth == 0:
            return masked[start:position + 1]
    return masked[start:]


def doc_before(text, index):
    """Return the plain-text /// summary directly above the declaration that starts at index."""
    lines, position = [], text.rfind("\n", 0, index)
    while position > 0:
        begin = text.rfind("\n", 0, position)
        line = text[begin + 1:position].strip()
        if line.startswith("///"):
            lines.insert(0, line)
        elif not line.startswith("["):
            break
        position = begin
    plain = " ".join(line.lstrip("/").strip() for line in lines)
    return re.sub(r"\s+", " ", TAG_RE.sub("", plain).replace("&amp;", "&")).strip()


def describe_cron(cron):
    """Say a five-field cron expression in plain words when it is a simple one, else return it unchanged."""
    parts = cron.split()
    if len(parts) != 5:
        return cron
    minute, hour, day, month, weekday = parts
    if minute.startswith("*/") and hour == day == month == weekday == "*":
        return f"every {minute[2:]} minutes"
    if minute.isdigit() and hour == day == month == weekday == "*":
        return f"hourly, at minute {minute}"
    if minute.isdigit() and hour.isdigit() and day == month == weekday == "*":
        return f"daily at {int(hour):02d}:{int(minute):02d}"
    return cron


def touched_entities(body, known):
    """Entity names that appear in code (not strings or comments) of the given block."""
    return sorted(name for name in known if re.search(rf"\b{re.escape(name)}\b", body))


def class_at(masked, index):
    """Name of the last class declared before index in a file."""
    names = [m.group(1) for m in CLASS_RE.finditer(masked, 0, index)]
    return names[-1] if names else ""


def method_at(masked, index):
    """Name of the last method-like declaration before index (the enclosing method of a call)."""
    found = re.findall(r"(?:public|private|protected|internal)\s[^;{=]*?\b(\w+)\s*\(", masked[max(0, index - 6000):index])
    return found[-1] if found else ""


def class_header(masked, class_match):
    """Text between a class name and its opening brace (base types and interfaces)."""
    end = masked.find("{", class_match.end())
    return masked[class_match.end():end] if end >= 0 else ""


def handler_events(header):
    """Event types a class header listens to: entity-changed entities and other event names."""
    entities, events = [], []
    for match in HANDLER_RE.finditer(header):
        generic = match.group(1) or match.group(2)
        entity = ENTITY_EVENT_RE.search(generic)
        (entities if entity else events).append(entity.group(1) if entity else generic.strip())
    return entities, events


def read_files(roots):
    """Yield (path, original text, masked text) for every C# file under the roots."""
    for root in roots:
        for path in Path(root).rglob("*.cs"):
            if SKIP_DIRS.intersection(path.parts):
                continue
            text = path.read_text(encoding="utf-8-sig", errors="replace")
            yield path, text, mask(text)


def scheduled_jobs(files, known):
    """Find [ScheduledJob] classes with their schedule, summary, touched entities and queued calls."""
    jobs = []
    for path, text, masked in files:
        for match in SCHEDULED_RE.finditer(text):
            class_match = CLASS_RE.search(masked, match.end())
            if not class_match:
                continue
            body = block_after(masked, class_match.end())
            cron = next((s for s in re.findall(r'"([^"]*)"', match.group(1)) if CRON_CHARS.match(s) and s.count(" ") == 4), "")
            jobs.append({
                "name": class_match.group(1), "kind": "scheduled", "cron": cron, "schedule": describe_cron(cron),
                "summary": doc_before(text, match.start()), "file": path.name,
                "entities": touched_entities(body, known), "calls": sorted({f"{a}.{b}" for a, b in CALL_RE.findall(body)}),
                "triggers": [{"kind": "schedule", "source": describe_cron(cron) or "schedule", "entities": [], "via": ""}],
            })
    return jobs


def interface_methods(files, wanted):
    """Methods (with docs) of the interfaces that background jobs are enqueued on."""
    methods = {}
    for path, text, masked in files:
        for match in re.finditer(r"\binterface\s+(I\w+)", masked):
            if match.group(1) not in wanted:
                continue
            body = block_after(masked, match.end())
            origin = masked.find("{", match.end())
            for method in re.finditer(r"\bTask(?:<[^>]*>)?\s+(\w+)\s*\(", body):
                position = origin + method.start()
                methods[method.group(1)] ={"interface": match.group(1), "summary": doc_before(text, position), "file": path.name}
    return methods


def implementation_bodies(files, interfaces):
    """Map method name to the masked body of its implementation in classes that implement the interfaces."""
    bodies = {}
    for _path, _text, masked in files:
        for match in CLASS_RE.finditer(masked):
            header = class_header(masked, match)
            if not any(re.search(rf"\b{name}\b", header) for name in interfaces):
                continue
            class_body = block_after(masked, match.end())
            for method in re.finditer(r"\bTask(?:<[^>]*>)?\s+(\w+)\s*\(", class_body):
                bodies[method.group(1)] = block_after(class_body, method.end())
    return bodies


def site_kind(header, entities, events):
    """Classify the class that enqueues a job: entity event handler, other event handler, scheduled job or service."""
    if entities:
        return "entity event"
    if events:
        return "event"
    return "scheduled job" if "ScheduledJobBase" in header else "service call"


def make_site(masked, match, job, mode):
    """Describe one enqueue call: the job it queues, the class and method that make the call, and that class's events."""
    class_name = class_at(masked, match.start())
    class_match = re.search(rf"\bclass\s+{class_name}\b", masked)
    header = class_header(masked, class_match) if class_match else ""
    entities, events = handler_events(header)
    return {"job": job, "source": class_name, "kind": site_kind(header, entities, events), "entities": entities,
            "via": method_at(masked, match.start()), "mode": mode, "events": events}


def enqueue_sites(files):
    """Every call that queues an interface method as a job (Hangfire style, sync or async lambda, recurring too)."""
    return [make_site(masked, match, match.group(3), MODES[match.group(1).lower()])
            for _path, _text, masked in files for match in ENQUEUE_RE.finditer(masked)]


def abp_sites(files):
    """Every IBackgroundJobManager.EnqueueAsync(new XArgs ...) call: the job is identified by its args type."""
    return [make_site(masked, match, match.group(1), "enqueue")
            for _path, _text, masked in files for match in ABP_ENQUEUE_RE.finditer(masked)]


def abp_jobs(files, known):
    """ABP background jobs: classes deriving from BackgroundJob<TArgs> / AsyncBackgroundJob<TArgs>, with their enqueue sites."""
    sites = abp_sites(files)
    jobs = []
    for path, text, masked in files:
        for match in CLASS_RE.finditer(masked):
            args = ABP_JOB_RE.search(class_header(masked, match))
            if not args:
                continue
            triggers = [{"kind": s["kind"], "source": s["source"], "entities": s["entities"], "via": s["via"], "mode": s["mode"]}
                        for s in sites if s["job"] == args.group(1)]
            jobs.append({
                "name": match.group(1), "kind": "queued", "schedule": "on demand (queued)", "cron": "",
                "summary": doc_before(text, match.start()), "file": path.name,
                "entities": touched_entities(block_after(masked, match.end()), known), "calls": [],
                "triggers": triggers or [{"kind": "not queued in scanned code", "source": "", "entities": [], "via": ""}],
            })
    return jobs


def queued_jobs(files, known):
    """Queued jobs: interface methods that something enqueues, with triggers and touched entities."""
    sites = enqueue_sites(files)
    methods = interface_methods(files, {m.group(2) for _p, _t, masked in files for m in ENQUEUE_RE.finditer(masked)})
    bodies = implementation_bodies(files, {m["interface"] for m in methods.values()})
    jobs = []
    for name, info in sorted(methods.items()):
        body = bodies.get(name, "")
        triggers = [{"kind": s["kind"], "source": s["source"], "entities": s["entities"], "via": s["via"], "mode": s["mode"]}
                    for s in sites if s["job"] == name]
        jobs.append({
            "name": name, "kind": "queued", "schedule": "on demand (queued)", "cron": "", "summary": info["summary"],
            "file": info["file"], "entities": touched_entities(body, known),
            "calls": sorted(other for other in methods if other != name and re.search(rf"\b{other}\b", body)),
            "triggers": triggers or [{"kind": "not queued in scanned code", "source": "", "entities": [], "via": ""}],
        })
    return jobs


def event_handlers(files, known):
    """Classes that listen to events (including entity-changed events): what they react to and touch."""
    handlers = []
    for path, text, masked in files:
        for match in CLASS_RE.finditer(masked):
            entities, events = handler_events(class_header(masked, match))
            if not entities and not events:
                continue
            handlers.append({
                "name": match.group(1), "kind": "event handler", "cron": "", "schedule": "on change / event",
                "summary": doc_before(text, match.start()), "file": path.name,
                "entities": touched_entities(block_after(masked, match.end()), known),
                "calls": [], "triggers": [{"kind": "entity event" if entities else "event", "source": match.group(1),
                                           "entities": entities, "via": ", ".join(events)}],
            })
    return handlers


def link_runs(jobs):
    """Add 'runs' (queued jobs a job calls) and 'runBy' (jobs that call a queued job) by name."""
    names = {job["name"] for job in jobs}
    for job in jobs:
        job["runs"] = sorted({call.split(".")[-1] for call in job["calls"]} & names)
    for job in jobs:
        job["runBy"] = sorted(other["name"] for other in jobs if job["name"] in other["runs"])
    return jobs


def scan_jobs(roots, known_entities):
    """Scan the roots and return scheduled jobs, queued jobs and event handlers, linked together."""
    files = list(read_files(roots))
    known = sorted(known_entities)
    return link_runs(scheduled_jobs(files, known) + queued_jobs(files, known) + abp_jobs(files, known) + event_handlers(files, known))
