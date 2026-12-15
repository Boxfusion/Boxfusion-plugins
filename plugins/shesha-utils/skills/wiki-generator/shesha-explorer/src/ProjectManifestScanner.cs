namespace SheshaExplorer;

using System.Text.RegularExpressions;
using System.Xml.Linq;

/// <summary>
/// Reads every csproj under the source path and lists its package and project
/// references. Versions written as $(Property) are resolved from the csproj's own
/// PropertyGroups and from the .props files in its parent folders, so no restore
/// or build is needed.
/// </summary>
public static class ProjectManifestScanner
{
    private const int MaxPropertyDepth = 5;
    private static readonly Regex PropertyRef = new(@"\$\(([^)]+)\)", RegexOptions.Compiled);

    /// <summary>Finds and parses all csproj files below <paramref name="sourcePath"/>.</summary>
    /// <param name="sourcePath">Root folder given as --source-path.</param>
    /// <returns>One manifest per project, ordered by name.</returns>
    public static List<ProjectManifest> Scan(string sourcePath)
    {
        var results = new List<ProjectManifest>();
        foreach (var file in EnumerateProjectFiles(sourcePath))
        {
            var manifest = TryParse(file);
            if (manifest != null) results.Add(manifest);
        }
        return results.OrderBy(m => m.Name, StringComparer.OrdinalIgnoreCase).ToList();
    }

    private static IEnumerable<string> EnumerateProjectFiles(string sourcePath) =>
        Directory.EnumerateFiles(sourcePath, "*.csproj", SearchOption.AllDirectories)
            .Where(f => !f.Split('/', '\\').Any(s =>
                s.Equals("bin", StringComparison.OrdinalIgnoreCase) ||
                s.Equals("obj", StringComparison.OrdinalIgnoreCase) ||
                s.Equals("node_modules", StringComparison.OrdinalIgnoreCase)));

    private static ProjectManifest? TryParse(string file)
    {
        try
        {
            var doc = XDocument.Load(file);
            var dir = Path.GetDirectoryName(file)!;
            var name = Path.GetFileNameWithoutExtension(file);
            var props = LoadProperties(dir, doc);
            var central = LoadCentralVersions(dir);

            var packages = doc.Descendants()
                .Where(e => e.Name.LocalName == "PackageReference")
                .Select(e => ToPackageRef(e, props, central))
                .Where(p => p != null)
                .Select(p => p!)
                .GroupBy(p => p.Id, StringComparer.OrdinalIgnoreCase)
                .Select(g => g.First())
                .OrderBy(p => p.Id, StringComparer.OrdinalIgnoreCase)
                .ToList();

            var projectRefs = doc.Descendants()
                .Where(e => e.Name.LocalName == "ProjectReference")
                .Select(e => Path.GetFileNameWithoutExtension(
                    ((string?)e.Attribute("Include") ?? "").Replace('\\', '/')))
                .Where(n => n.Length > 0)
                .Distinct()
                .ToList();

            var root = props.GetValueOrDefault("RootNamespace") ?? name;
            return new ProjectManifest(name, dir, Substitute(root, props), packages, projectRefs);
        }
        catch
        {
            return null; // an unreadable csproj must not abort the whole run
        }
    }

    private static PackageRef? ToPackageRef(
        XElement e, Dictionary<string, string> props, Dictionary<string, string> central)
    {
        var id = (string?)e.Attribute("Include") ?? (string?)e.Attribute("Update");
        if (string.IsNullOrWhiteSpace(id)) return null;

        var raw = (string?)e.Attribute("Version")
                  ?? e.Elements().FirstOrDefault(x => x.Name.LocalName == "Version")?.Value
                  ?? central.GetValueOrDefault(id);
        if (raw == null) return new PackageRef(id, "", false);

        var version = Substitute(raw, props);
        return new PackageRef(id, version, !version.Contains("$("));
    }

    /// <summary>
    /// Collects MSBuild properties: the project's own first, then every .props file
    /// found walking up from the project folder until a git root or the drive root.
    /// </summary>
    private static Dictionary<string, string> LoadProperties(string projectDir, XDocument project)
    {
        var props = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        AddProperties(props, project);

        foreach (var dir in WalkUp(projectDir))
        {
            foreach (var propsFile in Directory.EnumerateFiles(dir, "*.props", SearchOption.TopDirectoryOnly))
            {
                try { AddProperties(props, XDocument.Load(propsFile)); }
                catch { /* skip an unreadable props file */ }
            }
        }
        return props;
    }

    private static void AddProperties(Dictionary<string, string> props, XDocument doc)
    {
        foreach (var group in doc.Descendants().Where(e => e.Name.LocalName == "PropertyGroup"))
        {
            foreach (var p in group.Elements())
            {
                var key = p.Name.LocalName;
                if (!p.HasElements && !props.ContainsKey(key)) props[key] = p.Value.Trim();
            }
        }
    }

    /// <summary>Reads &lt;PackageVersion&gt; items from Directory.Packages.props files.</summary>
    private static Dictionary<string, string> LoadCentralVersions(string projectDir)
    {
        var versions = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var dir in WalkUp(projectDir))
        {
            var file = Path.Combine(dir, "Directory.Packages.props");
            if (!File.Exists(file)) continue;
            try
            {
                foreach (var e in XDocument.Load(file).Descendants()
                             .Where(x => x.Name.LocalName == "PackageVersion"))
                {
                    var id = (string?)e.Attribute("Include");
                    var v = (string?)e.Attribute("Version");
                    if (id != null && v != null && !versions.ContainsKey(id)) versions[id] = v;
                }
            }
            catch { /* skip an unreadable file */ }
        }
        return versions;
    }

    private static IEnumerable<string> WalkUp(string startDir)
    {
        var dir = new DirectoryInfo(startDir);
        while (dir != null)
        {
            yield return dir.FullName;
            if (Directory.Exists(Path.Combine(dir.FullName, ".git")) ||
                File.Exists(Path.Combine(dir.FullName, ".git"))) yield break;
            dir = dir.Parent;
        }
    }

    private static string Substitute(string value, Dictionary<string, string> props)
    {
        for (var i = 0; i < MaxPropertyDepth && value.Contains("$("); i++)
        {
            var next = PropertyRef.Replace(value, m =>
                props.TryGetValue(m.Groups[1].Value, out var v) ? v : m.Value);
            if (next == value) break;
            value = next;
        }
        return value;
    }
}
