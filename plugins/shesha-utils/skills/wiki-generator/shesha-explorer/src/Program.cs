using SheshaExplorer;

// ── Parse args ────────────────────────────────────────────────────────────────

string? dllPath    = null;
string? nsPrefix   = null;
string? outputFile = null;
string? sourcePath = null;
string? nugetCache = null;
string modulePackages = "Shesha.,Boxfusion.";

// BUG 5 FIX: bounds-checked argument parsing
for (int i = 0; i < args.Length; i++)
{
    switch (args[i])
    {
        case "--dll-path":
            if (i + 1 >= args.Length) { ArgError("--dll-path"); return 1; }
            dllPath = args[++i];
            break;
        case "--namespace":
            if (i + 1 >= args.Length) { ArgError("--namespace"); return 1; }
            nsPrefix = args[++i];
            break;
        case "--output":
            if (i + 1 >= args.Length) { ArgError("--output"); return 1; }
            outputFile = args[++i];
            break;
        case "--source-path":
            if (i + 1 >= args.Length) { ArgError("--source-path"); return 1; }
            sourcePath = args[++i];
            break;
        case "--nuget-cache":
            if (i + 1 >= args.Length) { ArgError("--nuget-cache"); return 1; }
            nugetCache = args[++i];
            break;
        case "--module-packages":
            if (i + 1 >= args.Length) { ArgError("--module-packages"); return 1; }
            modulePackages = args[++i];
            break;
        case "--help":
            PrintHelp();
            return 0;
        default:
            Console.Error.WriteLine($"Unknown argument: {args[i]}");
            Console.Error.WriteLine("Run with --help for usage.");
            return 1;
    }
}

if (sourcePath != null && !Directory.Exists(sourcePath))
{
    Console.Error.WriteLine($"ERROR: Source path does not exist: {sourcePath}");
    return 1;
}

if (sourcePath == null && dllPath == null)
{
    Console.Error.WriteLine("ERROR: --dll-path or --source-path is required.");
    Console.Error.WriteLine(
        "Usage: dotnet run --project src -- " +
        "--dll-path ./bin/Release/net8.0/ [--namespace MyCompany] [--output graph.json]");
    return 1;
}

Graph graph;
List<Reflector.SmellReport> smells;
RoslynContext? roslynContext = null;

Console.Error.WriteLine($"SheshaExplorer v1.0");

if (sourcePath != null && dllPath != null)
{
    // ── Combined mode: source-path first, then dll-path, then merge ────────────
    // Source-path runs first and becomes the base graph — it already has
    // finer controller-action granularity and better permission detection
    // than reflection alone (see GraphMerge.cs for why). Reflection runs
    // second and contributes anything it found that source parsing didn't.
    Console.Error.WriteLine("Combined mode: running --source-path first, then --dll-path, then merging both.");

    var sourceResult = TryRunSourceAnalysis(sourcePath, nsPrefix, dllPath);
    if (sourceResult == null) return 1;

    var dllResult = TryRunDllReflection(dllPath, nsPrefix);
    if (dllResult == null) return 1;

    Console.Error.WriteLine(
        $"  Source pass: {sourceResult.Value.graph.AllNodes.Count} nodes, {sourceResult.Value.graph.AllEdges.Count} edges");
    Console.Error.WriteLine(
        $"  DLL pass:    {dllResult.Value.graph.AllNodes.Count} nodes, {dllResult.Value.graph.AllEdges.Count} edges");

    var (mergedGraph, mergedSmells) = GraphMerge.Combine(
        sourceResult.Value.graph, sourceResult.Value.smells,
        dllResult.Value.graph, dllResult.Value.smells);

    graph         = mergedGraph;
    smells        = mergedSmells;
    roslynContext = sourceResult.Value.context;
}
else if (sourcePath != null)
{
    // ── Roslyn source analysis only ────────────────────────────────────────────
    var sourceResult = TryRunSourceAnalysis(sourcePath, nsPrefix, dllPath);
    if (sourceResult == null) return 1;

    graph         = sourceResult.Value.graph;
    smells        = sourceResult.Value.smells;
    roslynContext = sourceResult.Value.context;
}
else
{
    // ── Reflection only ─────────────────────────────────────────────────────────
    var dllResult = TryRunDllReflection(dllPath!, nsPrefix);
    if (dllResult == null) return 1;

    graph  = dllResult.Value.graph;
    smells = dllResult.Value.smells;
}

Console.Error.WriteLine(
    $"Discovered {graph.AllNodes.Count} nodes, {graph.AllEdges.Count} edges");

if (graph.AllNodes.Count == 0)
{
    Console.Error.WriteLine("WARNING: No Shesha nodes found.");
    Console.Error.WriteLine(
        "Try: --namespace YourCompany.YourProject");
    Console.Error.WriteLine(
        "Or:  Try --source-path instead if --dll-path found nothing, or vice versa.");
    // Don't exit — still produce empty JSON so the skill can explain the gap
}

// ── Run CA ────────────────────────────────────────────────────────────────────

Console.Error.WriteLine("Running cellular automaton propagation...");
var scores    = Automaton.CouplingScores(graph);
var reachable = Automaton.AllReachable(graph);
List<Node> dead = await Automaton.DeadNodes(graph, reachable, roslynContext);

var hotspotCount = scores.Count(s => s.Value >= 3.0);
Console.Error.WriteLine($"  Hotspots (coupling >= 3.0) : {hotspotCount}");
Console.Error.WriteLine($"  Dead code candidates       : {dead.Count}");
Console.Error.WriteLine($"  Code smells                : {smells.Sum(s => s.Smells.Count)}");

// ── Export ────────────────────────────────────────────────────────────────────

// Best-effort repo root for the git-churn risk multiplier: only nodes that
// carry a real FilePath (the Roslyn source-path pass — either --source-path
// alone, or the source pass inside combined mode) are affected —
// GitChurn.GetMultiplier returns 1.0 (no-op) for anything else, including a
// non-git directory, so this is safe to pass unconditionally.
var churnRepoRoot = sourcePath != null ? Path.GetFullPath(sourcePath) : Directory.GetCurrentDirectory();
ModuleReport? moduleReport = null;
WorkflowReport? workflowReport = null;
DomainModelReport? domainReport = null;
if (sourcePath != null)
{
    // Modules, packages and per-module entities: needs csproj files, so source mode only.
    Console.Error.WriteLine("Scanning modules, packages and entities...");
    var prefixes = modulePackages.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    var resolvedSource = Path.GetFullPath(sourcePath);
    moduleReport = new ModuleReportBuilder(new NuGetCache(nugetCache), prefixes)
        .Build(resolvedSource, RoslynSourceAnalyzer.FindSourceFiles(resolvedSource), graph);
    Console.Error.WriteLine(
        $"  Projects: {moduleReport.Projects.Count}, packages: {moduleReport.Packages.Count}, " +
        $"modules: {moduleReport.Modules.Count}, assemblies with entities: {moduleReport.Assemblies.Count}");
    foreach (var note in moduleReport.Notes) Console.Error.WriteLine($"  NOTE: {note}");

    var sourceFiles = RoslynSourceAnalyzer.FindSourceFiles(resolvedSource);
    workflowReport = WorkflowScanner.Scan(
        sourceFiles, file => ModuleReportBuilder.OwnerByPath(moduleReport.Projects, file)?.Name);
    Console.Error.WriteLine($"  Workflow definitions: {workflowReport.Definitions.Count}");

    var packageEntities = moduleReport.Assemblies
        .Where(a => a.Package != null)
        .SelectMany(a => a.Entities.Where(e => e.UsedByRepo).Select(e => e.Name))
        .ToHashSet();
    domainReport = DomainModelBuilder.Build(
        graph, packageEntities, file => ModuleReportBuilder.OwnerByPath(moduleReport.Projects, file)?.Name);
    Console.Error.WriteLine(
        $"  Domain model: {domainReport.Entities.Count} entities, {domainReport.Relations.Count} relations");
}

var json = Exporter.ToJson(graph, scores, dead, smells, churnRepoRoot, moduleReport, workflowReport, domainReport);

if (outputFile != null)
{
    // Ensure output directory exists
    var outDir = Path.GetDirectoryName(outputFile);
    if (!string.IsNullOrEmpty(outDir))
        Directory.CreateDirectory(outDir);

    File.WriteAllText(outputFile, json);
    Console.Error.WriteLine($"Graph written to: {Path.GetFullPath(outputFile)}");
    Console.Error.WriteLine("Ready for /wiki-generator Option 1 (New wiki gen)");
}
else
{
    Console.WriteLine(json);
}

Console.Error.WriteLine("Done.");
return 0;

// ── Helpers ───────────────────────────────────────────────────────────────────

static void ArgError(string flag)
{
    Console.Error.WriteLine($"ERROR: {flag} requires a value.");
    Console.Error.WriteLine("Run with --help for usage.");
}

static (Graph graph, List<Reflector.SmellReport> smells, RoslynContext context)? TryRunSourceAnalysis(
    string sourcePath, string? nsPrefix, string? dllPathForMetadata)
{
    var resolved = Path.GetFullPath(sourcePath);
    Console.Error.WriteLine($"Analyzing source in: {resolved}");
    if (nsPrefix != null)
        Console.Error.WriteLine($"Namespace filter: {nsPrefix}");
    else
        Console.Error.WriteLine(
            "TIP: Add --namespace YourCompany to filter to your project's types only.");

    try
    {
        return RoslynSourceAnalyzer.Analyze(resolved, nsPrefix, dllPathForMetadata);
    }
    catch (Exception ex)
    {
        Console.Error.WriteLine($"ERROR: Source analysis failed unexpectedly: {ex.Message}");
        Console.Error.WriteLine("The source folder may contain unparseable files.");
        Console.Error.WriteLine("Try adding --namespace YourCompany to filter to your types only.");
        return null;
    }
}

static (Graph graph, List<Reflector.SmellReport> smells)? TryRunDllReflection(string dllPath, string? nsPrefix)
{
    if (!Directory.Exists(dllPath))
    {
        Console.Error.WriteLine($"ERROR: DLL path does not exist: {dllPath}");
        Console.Error.WriteLine("Did you run 'dotnet build --configuration Release' first?");
        return null;
    }

    var dlls = Directory.GetFiles(dllPath, "*.dll", SearchOption.TopDirectoryOnly);
    if (dlls.Length == 0)
    {
        Console.Error.WriteLine($"ERROR: No .dll files found in {dllPath}");
        Console.Error.WriteLine("Suggestions:");
        Console.Error.WriteLine("  1. Run 'dotnet build --configuration Release' and retry");
        Console.Error.WriteLine(
            "  2. Use --source-path instead to analyze the .cs source directly, no build needed");
        return null;
    }

    // ── Path boundary check ─────────────────────────────────────────────────
    var resolvedDllPath = Path.GetFullPath(dllPath);
    var resolvedWorkDir = Path.GetFullPath(Directory.GetCurrentDirectory());

    if (!resolvedDllPath.StartsWith(resolvedWorkDir, StringComparison.OrdinalIgnoreCase))
    {
        Console.Error.WriteLine(
            $"WARNING: DLL path '{resolvedDllPath}' is outside " +
            $"the current directory '{resolvedWorkDir}'.");
        Console.Error.WriteLine(
            "This may reflect system or third-party assemblies unrelated to your project.");
        // FIX 4: Console.ReadLine() blocks forever when stdin is piped/redirected
        // (e.g. `echo y | dotnet run`). Auto-confirm in non-interactive mode.
        if (Console.IsInputRedirected)
        {
            Console.Error.WriteLine("Non-interactive mode — auto-confirming path boundary warning.");
        }
        else
        {
            Console.Error.Write("Continue anyway? (y/N): ");
            var confirm = Console.ReadLine()?.Trim().ToLowerInvariant();
            if (confirm != "y" && confirm != "yes")
            {
                Console.Error.WriteLine("Aborted.");
                return null;
            }
        }
    }

    // ── Reflect ──────────────────────────────────────────────────────────────
    Console.Error.WriteLine($"Reflecting assemblies in: {resolvedDllPath}");
    if (nsPrefix != null)
        Console.Error.WriteLine($"Namespace filter: {nsPrefix}");
    else
        Console.Error.WriteLine(
            "TIP: Add --namespace YourCompany to filter to your project's types only.");

    // FIX 14: surface any unexpected reflection failure as a clean error
    // instead of an unhandled-exception stack trace.
    try
    {
        return Reflector.Reflect(resolvedDllPath, nsPrefix);
    }
    catch (Exception ex)
    {
        Console.Error.WriteLine($"ERROR: Reflection failed unexpectedly: {ex.Message}");
        Console.Error.WriteLine("The DLL folder may contain incompatible assemblies.");
        Console.Error.WriteLine("Try adding --namespace YourCompany to filter to your types only.");
        return null;
    }
}

static void PrintHelp()
{
    Console.WriteLine("""
    SheshaExplorer — reflects Shesha .NET assemblies into a relationship graph

    Usage:
      dotnet run --project src -- --dll-path <path> [options]

    Options:
      --dll-path    <path>   Path to folder containing compiled .dll files (required unless --source-path is given)
      --source-path <path>   Path to a folder of .cs source files — analyzes source directly via Roslyn, no build required
      --namespace   <prefix> Only reflect types in this namespace prefix (recommended)
      --output      <file>   Write JSON to file instead of stdout
      --nuget-cache <path>   NuGet global-packages folder (default: NUGET_PACKAGES or ~/.nuget/packages);
                             used with --source-path to list package modules and their entities
      --module-packages <p>  Comma-separated package id prefixes to inspect for modules/entities
                             (default: Shesha.,Boxfusion.)
      --help                Show this help

    Both --dll-path and --source-path can be given together for a combined,
    more detailed graph: --source-path runs first (it already has per-action
    controller granularity, better permission detection, and file paths for
    git-churn scoring), then --dll-path runs second and contributes anything
    reflection found that source parsing didn't. The result is a real merge
    of both passes' knowledge, not just one pass with a detail backfilled.

    Examples:
      dotnet run --project src -- --dll-path ./bin/Release/net8.0/
      dotnet run --project src -- --dll-path ./bin/Release/net8.0/ --namespace Boxfusion
      dotnet run --project src -- --dll-path ./bin/Release/net8.0/ --namespace Boxfusion --output graph.json
      dotnet run --project src -- --dll-path ./bin/Release/net8.0/ --source-path ./src/ --namespace Boxfusion

    Output:
      JSON is written to --output file, or stdout if omitted.
      Pass it to /wiki-generator Option 1 (New wiki gen) to generate a wiki page.
    """);
}
