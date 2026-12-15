namespace SheshaExplorer;

using System.Text.RegularExpressions;
using System.Xml.Linq;

/// <summary>
/// Finds restored packages in the local NuGet cache (global-packages folder): their
/// assemblies and their declared dependencies. A package that was never restored on
/// this machine simply isn't found; callers report that instead of failing.
/// </summary>
public class NuGetCache
{
    private static readonly Regex FirstVersion = new(@"\d+(\.\d+){1,3}([-+][0-9A-Za-z.\-]+)?", RegexOptions.Compiled);
    private readonly string _root;

    /// <param name="overrideRoot">--nuget-cache value, or null to use NUGET_PACKAGES / ~/.nuget/packages.</param>
    public NuGetCache(string? overrideRoot)
    {
        _root = overrideRoot
                ?? Environment.GetEnvironmentVariable("NUGET_PACKAGES")
                ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".nuget", "packages");
    }

    /// <summary>True when the cache folder exists on this machine.</summary>
    public bool Exists => Directory.Exists(_root);

    /// <summary>The cache folder being used, for the report notes.</summary>
    public string Root => _root;

    /// <summary>Lists the DLLs of the best-matching target framework of a package.</summary>
    /// <returns>Empty when the package or version is not in the cache.</returns>
    public List<string> FindAssemblies(string id, string version)
    {
        var lib = Path.Combine(PackageDir(id, version), "lib");
        if (!Directory.Exists(lib)) return new List<string>();

        var tfm = Directory.GetDirectories(lib)
            .OrderByDescending(d => FrameworkRank(Path.GetFileName(d)))
            .FirstOrDefault();
        return tfm == null
            ? new List<string>()
            : Directory.GetFiles(tfm, "*.dll").ToList();
    }

    /// <summary>Reads the dependency list of the package's best target-framework group.</summary>
    /// <returns>Pairs of package id and the lowest version the nuspec allows.</returns>
    public List<(string Id, string Version)> FindDependencies(string id, string version)
    {
        var nuspec = Path.Combine(PackageDir(id, version), $"{id.ToLowerInvariant()}.nuspec");
        if (!File.Exists(nuspec)) return new List<(string, string)>();

        try
        {
            var groups = XDocument.Load(nuspec).Descendants()
                .Where(e => e.Name.LocalName == "group")
                .ToList();
            var best = groups
                .OrderByDescending(g => FrameworkRank(((string?)g.Attribute("targetFramework") ?? "").TrimStart('.')))
                .FirstOrDefault();
            var deps = (best?.Elements() ?? Enumerable.Empty<XElement>())
                .Where(e => e.Name.LocalName == "dependency");
            return deps.Select(d => ((string?)d.Attribute("id") ?? "", LowerBound((string?)d.Attribute("version"))))
                .Where(d => d.Item1.Length > 0)
                .ToList();
        }
        catch
        {
            return new List<(string, string)>();
        }
    }

    /// <summary>True when the exact package version folder exists in the cache.</summary>
    public bool Has(string id, string version) => Directory.Exists(PackageDir(id, version));

    private string PackageDir(string id, string version) =>
        Path.Combine(_root, id.ToLowerInvariant(), version.ToLowerInvariant());

    private static string LowerBound(string? range)
    {
        var match = FirstVersion.Match(range ?? "");
        return match.Success ? match.Value : "";
    }

    /// <summary>Higher is better: newer net* beats netstandard beats anything else.</summary>
    private static int FrameworkRank(string tfm)
    {
        var lower = tfm.ToLowerInvariant();
        var digits = Regex.Match(lower, @"\d+(\.\d+)?");
        var number = digits.Success ? double.Parse(digits.Value, System.Globalization.CultureInfo.InvariantCulture) : 0;
        // Modern .NET is "net8.0" (has a dot); .NET Framework is "net48" (no dot) and ranks low.
        if (Regex.IsMatch(lower, @"^net\d+\.\d+"))
            return (int)(number * 1000) + 100000;
        if (lower.StartsWith("netcoreapp")) return (int)(number * 1000) + 50000;
        if (lower.StartsWith("netstandard")) return (int)(number * 1000);
        return 0;
    }
}
