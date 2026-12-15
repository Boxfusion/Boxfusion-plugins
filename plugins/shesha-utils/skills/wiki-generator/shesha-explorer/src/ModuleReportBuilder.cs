namespace SheshaExplorer;

/// <summary>
/// Joins the csproj scan, the source module scan, the package assemblies and the
/// graph's entities into one <see cref="ModuleReport"/>: which projects reference
/// which packages, which Shesha modules exist and depend on which, and which entities
/// each module's assembly holds.
/// </summary>
public class ModuleReportBuilder
{
    private const string NotResolved = "(not resolved)";
    private readonly NuGetCache _cache;
    private readonly string[] _modulePackagePrefixes;

    /// <param name="cache">Where restored packages are looked up.</param>
    /// <param name="modulePackagePrefixes">Package id prefixes whose assemblies are inspected (default Shesha., Boxfusion.).</param>
    public ModuleReportBuilder(NuGetCache cache, string[] modulePackagePrefixes)
    {
        _cache = cache;
        _modulePackagePrefixes = modulePackagePrefixes;
    }

    /// <summary>Builds the report for everything under <paramref name="sourcePath"/>.</summary>
    /// <param name="sourcePath">The --source-path folder.</param>
    /// <param name="sourceFiles">The .cs files already discovered for the analysis.</param>
    /// <param name="graph">The finished graph; its DomainEntity nodes become project entities.</param>
    public ModuleReport Build(string sourcePath, IEnumerable<string> sourceFiles, Graph graph)
    {
        _packageModules.Clear();
        var report = new ModuleReport { Projects = ProjectManifestScanner.Scan(sourcePath) };
        var scan = ModuleDeclarationScanner.Scan(sourceFiles);

        if (!_cache.Exists)
            report.Notes.Add($"NuGet cache not found at {_cache.Root}; package modules and entities are not listed.");

        var projectAssemblies = BuildProjectAssemblies(report.Projects, scan, graph);
        var packageAssemblies = BuildPackageAssemblies(report, scan.Identifiers);

        report.Assemblies = projectAssemblies.Concat(packageAssemblies).ToList();
        report.Packages = BuildPackageSummaries(report);
        if (report.Packages.Any(p => !p.Direct))
            report.Notes.Add(
                "Packages with Direct=false are transitive: their version is the lowest the parent package allows, " +
                "not necessarily the restored one. Entities are detected from [Entity] or an *Entity base class, " +
                "so an entity inheriting from a base in another assembly can be missed.");
        report.Modules = BuildModuleSummaries(report.Assemblies, scan, report.Projects);
        return report;
    }

    // ── Project side ─────────────────────────────────────────────────────────

    private static List<AssemblyInfo> BuildProjectAssemblies(
        List<ProjectManifest> projects, SourceScan scan, Graph graph)
    {
        var byProject = projects.ToDictionary(p => p.Name, p => new AssemblyInfo { Name = p.Name });

        foreach (var m in scan.Modules)
        {
            var owner = OwnerByPath(projects, m.FilePath);
            if (owner != null) byProject[owner.Name].Modules.Add(m.ClassName);
        }

        foreach (var node in graph.AllNodes.Where(n => n.Type == NodeType.DomainEntity))
        {
            var owner = OwnerByPath(projects, node.FilePath) ?? OwnerByNamespace(projects, node.Namespace);
            if (owner != null)
                byProject[owner.Name].Entities.Add(new EntityInfo(node.Name, node.Namespace, true));
        }

        return byProject.Values
            .Where(a => a.Modules.Count > 0 || a.Entities.Count > 0)
            .Select(Sorted)
            .ToList();
    }

    /// <summary>The project whose folder contains the file (deepest match), or null.</summary>
    public static ProjectManifest? OwnerByPath(List<ProjectManifest> projects, string? filePath)
    {
        if (filePath == null) return null;
        var full = Path.GetFullPath(filePath);
        return projects
            .Where(p => full.StartsWith(p.Directory + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            .OrderByDescending(p => p.Directory.Length)
            .FirstOrDefault();
    }

    private static ProjectManifest? OwnerByNamespace(List<ProjectManifest> projects, string ns) =>
        projects
            .Where(p => ns.StartsWith(p.RootNamespace, StringComparison.OrdinalIgnoreCase))
            .OrderByDescending(p => p.RootNamespace.Length)
            .FirstOrDefault();

    private static AssemblyInfo Sorted(AssemblyInfo a)
    {
        a.Modules = a.Modules.Distinct().OrderBy(m => m).ToList();
        a.Entities = a.Entities
            .GroupBy(e => $"{e.Namespace}.{e.Name}")
            .Select(g => g.First())
            .OrderBy(e => e.Name)
            .ToList();
        return a;
    }

    // ── Package side ─────────────────────────────────────────────────────────

    private List<AssemblyInfo> BuildPackageAssemblies(ModuleReport report, HashSet<string> identifiers)
    {
        var result = new List<AssemblyInfo>();
        foreach (var (id, version) in ResolvePackageClosure(report))
        {
            foreach (var dll in _cache.FindAssemblies(id, version))
            {
                var scan = PackageAssemblyInspector.Inspect(dll, ModuleOrigin.Package);
                if (scan == null || (scan.Modules.Count == 0 && scan.Entities.Count == 0)) continue;

                result.Add(Sorted(new AssemblyInfo
                {
                    Name = scan.Name,
                    Origin = ModuleOrigin.Package,
                    Package = id,
                    Version = version,
                    Modules = scan.Modules.Select(m => m.ClassName).ToList(),
                    Entities = scan.Entities
                        .Select(e => new EntityInfo(e.Name, e.Namespace, identifiers.Contains(e.Name)))
                        .ToList()
                }));
                _packageModules.AddRange(scan.Modules);
            }
        }
        return result;
    }

    private readonly List<ModuleDecl> _packageModules = new();

    /// <summary>
    /// Direct package references whose id matches a module prefix, plus their
    /// transitive dependencies that match too, each with one version.
    /// </summary>
    private IEnumerable<(string Id, string Version)> ResolvePackageClosure(ModuleReport report)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var queue = new Queue<(string Id, string Version)>(
            report.Projects.SelectMany(p => p.Packages)
                .Where(p => p.Resolved && MatchesPrefix(p.Id))
                .Select(p => (p.Id, p.Version)));

        while (queue.Count > 0)
        {
            var (id, version) = queue.Dequeue();
            if (!seen.Add(id)) continue;
            yield return (id, version);

            foreach (var dep in _cache.FindDependencies(id, version).Where(d => MatchesPrefix(d.Id) && d.Version.Length > 0))
                queue.Enqueue(dep);
        }
    }

    private bool MatchesPrefix(string id) =>
        _modulePackagePrefixes.Any(p => id.StartsWith(p, StringComparison.OrdinalIgnoreCase));

    private List<PackageSummary> BuildPackageSummaries(ModuleReport report)
    {
        var rows = new Dictionary<string, PackageSummary>(StringComparer.OrdinalIgnoreCase);

        foreach (var project in report.Projects)
        {
            foreach (var p in project.Packages)
            {
                if (!rows.TryGetValue(p.Id, out var row))
                    rows[p.Id] = row = new PackageSummary
                    {
                        Id = p.Id, Version = p.Version, Direct = true,
                        InCache = p.Resolved && _cache.Has(p.Id, p.Version)
                    };
                row.UsedBy.Add(project.Name);
            }
        }

        foreach (var asm in report.Assemblies)
        {
            if (asm.Package == null || rows.ContainsKey(asm.Package)) continue;
            rows[asm.Package] = new PackageSummary
            {
                Id = asm.Package, Version = asm.Version ?? "", Direct = false, InCache = true
            };
        }

        return rows.Values.OrderByDescending(r => r.Direct).ThenBy(r => r.Id, StringComparer.OrdinalIgnoreCase).ToList();
    }

    // ── Module table ─────────────────────────────────────────────────────────

    private List<ModuleSummary> BuildModuleSummaries(
        List<AssemblyInfo> allAssemblies, SourceScan scan, List<ProjectManifest> projects)
    {
        var summaries = new List<ModuleSummary>();
        foreach (var m in scan.Modules)
        {
            var owner = OwnerByPath(projects, m.FilePath);
            summaries.Add(new ModuleSummary
            {
                ClassName = m.ClassName, FriendlyName = m.FriendlyName, Origin = ModuleOrigin.Project,
                Assembly = owner?.Name ?? NotResolved, DependsOn = m.DependsOn
            });
        }
        foreach (var m in _packageModules)
        {
            var asm = allAssemblies.FirstOrDefault(a => a.Name == m.Assembly);
            var pkg = asm?.Package;
            summaries.Add(new ModuleSummary
            {
                EntitiesUsed = asm?.Entities.Where(e => e.UsedByRepo).Select(e => e.Name).ToList() ?? new List<string>(),
                ClassName = m.ClassName, Origin = ModuleOrigin.Package,
                Assembly = pkg == null || pkg.Equals(m.Assembly, StringComparison.OrdinalIgnoreCase)
                    ? m.Assembly
                    : $"{m.Assembly} ({pkg})",
                DependsOn = m.DependsOn
            });
        }

        AddUnresolvedTargets(summaries);
        FillDependedOnBy(summaries);
        return summaries
            .OrderBy(s => s.Origin).ThenBy(s => s.Assembly).ThenBy(s => s.ClassName)
            .ToList();
    }

    /// <summary>Targets of [DependsOn] with no known declaration (ABP framework modules, uninstalled packages).</summary>
    private static void AddUnresolvedTargets(List<ModuleSummary> summaries)
    {
        var known = summaries.Select(s => s.ClassName).ToHashSet();
        var missing = summaries.SelectMany(s => s.DependsOn).Where(d => !known.Contains(d)).Distinct().ToList();
        summaries.AddRange(missing.Select(name => new ModuleSummary
        {
            ClassName = name, Origin = ModuleOrigin.External, Assembly = NotResolved
        }));
    }

    private static void FillDependedOnBy(List<ModuleSummary> summaries)
    {
        foreach (var m in summaries)
            foreach (var target in m.DependsOn.Distinct())
                summaries.Where(s => s.ClassName == target).ToList()
                    .ForEach(s => s.DependedOnBy.Add(m.ClassName));
    }
}
