namespace SheshaExplorer;

/// <summary>Where a module or assembly comes from, as shown in the wiki.</summary>
public static class ModuleOrigin
{
    public const string Project = "Project";
    public const string Package = "Package";
    public const string External = "External";
}

/// <summary>A single PackageReference after MSBuild property substitution.</summary>
public record PackageRef(string Id, string Version, bool Resolved);

/// <summary>A csproj found under the source path, with its references.</summary>
public record ProjectManifest(
    string Name,
    string Directory,
    string RootNamespace,
    List<PackageRef> Packages,
    List<string> ProjectReferences);

/// <summary>A module class found in source or in a package assembly.</summary>
public record ModuleDecl(
    string ClassName,
    string Namespace,
    string? FriendlyName,
    List<string> DependsOn,
    string Assembly,
    string Origin);

/// <summary>An entity class listed under an assembly.</summary>
public record EntityInfo(string Name, string Namespace, bool UsedByRepo);

/// <summary>Everything the explorer learned about one assembly (project or package).</summary>
public class AssemblyInfo
{
    public string Name { get; set; } = "";
    public string Origin { get; set; } = ModuleOrigin.Project;
    public string? Package { get; set; }
    public string? Version { get; set; }
    public List<string> Modules { get; set; } = new();
    public List<EntityInfo> Entities { get; set; } = new();
}

/// <summary>The full modules-and-dependencies report written to graph.json.</summary>
public class ModuleReport
{
    public List<ProjectManifest> Projects { get; set; } = new();
    public List<PackageSummary> Packages { get; set; } = new();
    public List<ModuleSummary> Modules { get; set; } = new();
    public List<AssemblyInfo> Assemblies { get; set; } = new();
    public List<string> Notes { get; set; } = new();
}

/// <summary>One row of the package table.</summary>
public class PackageSummary
{
    public string Id { get; set; } = "";
    public string Version { get; set; } = "";
    public bool Direct { get; set; }
    public bool InCache { get; set; }
    public List<string> UsedBy { get; set; } = new();
}

/// <summary>One row of the module table, with both dependency directions.</summary>
public class ModuleSummary
{
    public string ClassName { get; set; } = "";
    public string? FriendlyName { get; set; }
    public string Origin { get; set; } = ModuleOrigin.Project;
    public string Assembly { get; set; } = "";
    public List<string> DependsOn { get; set; } = new();
    public List<string> DependedOnBy { get; set; } = new();

    /// <summary>For a package module: entities of its assembly that this repo's source names.</summary>
    public List<string> EntitiesUsed { get; set; } = new();
}
