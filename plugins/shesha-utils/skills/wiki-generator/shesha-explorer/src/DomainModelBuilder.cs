namespace SheshaExplorer;

using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

/// <summary>One public property of an entity, with the entity it points at when there is one.</summary>
public record DomainProperty(string Name, string Type, bool Many, string? Target, string? TargetOrigin);

/// <summary>An entity with its base type and properties, as facts for the domain model page.</summary>
public class DomainEntity
{
    public string Name { get; set; } = "";
    public string Namespace { get; set; } = "";
    public string Project { get; set; } = "";
    public string? BaseType { get; set; }
    public List<DomainProperty> Properties { get; set; } = new();
}

/// <summary>A link between two entities: an association through a property, or inheritance.</summary>
public record DomainRelation(string From, string To, string Kind, string? Property, bool Many, string ToOrigin);

/// <summary>The domainModel block written to graph.json.</summary>
public class DomainModelReport
{
    public List<DomainEntity> Entities { get; set; } = new();
    public List<DomainRelation> Relations { get; set; } = new();
}

/// <summary>
/// Reads each entity class's properties from source and finds the links between entities:
/// a property whose type (or collection item type) is another entity, or a base class that is
/// one. Entities from Shesha packages count as targets only when this repo's source names them.
/// This holds the facts only; grouping them into domain areas and drawing diagrams is the
/// model's job at wiki-writing time.
/// </summary>
public static class DomainModelBuilder
{
    private static readonly string[] CollectionTypes = ["List", "IList", "ICollection", "IEnumerable", "HashSet", "ISet"];

    /// <summary>Builds the report for the DomainEntity nodes of the graph.</summary>
    /// <param name="graph">The finished graph.</param>
    /// <param name="packageEntities">Entity names from package assemblies that the repo uses.</param>
    /// <param name="projectOf">Maps a file path to its project name, or null.</param>
    public static DomainModelReport Build(Graph graph, ISet<string> packageEntities, Func<string, string?> projectOf)
    {
        var nodes = graph.AllNodes.Where(n => n.Type == NodeType.DomainEntity && n.FilePath != null).ToList();
        var projectNames = nodes.Select(n => n.Name).ToHashSet();
        var report = new DomainModelReport();

        foreach (var node in nodes.OrderBy(n => n.Name))
        {
            var entity = ReadEntity(node, projectOf, projectNames, packageEntities);
            if (entity == null) continue;
            report.Entities.Add(entity);
            report.Relations.AddRange(RelationsOf(entity, projectNames, packageEntities));
        }
        return report;
    }

    private static DomainEntity? ReadEntity(
        Node node, Func<string, string?> projectOf, HashSet<string> projectNames, ISet<string> packageEntities)
    {
        ClassDeclarationSyntax? cls;
        try
        {
            cls = CSharpSyntaxTree.ParseText(File.ReadAllText(node.FilePath!)).GetRoot()
                .DescendantNodes().OfType<ClassDeclarationSyntax>()
                .FirstOrDefault(c => c.Identifier.Text == node.Name);
        }
        catch
        {
            return null; // unreadable file: leave the entity out of the model
        }
        if (cls == null) return null;

        return new DomainEntity
        {
            Name = node.Name,
            Namespace = node.Namespace,
            Project = projectOf(node.FilePath!) ?? "",
            BaseType = cls.BaseList?.Types.Select(t => SimpleName(t.Type)).FirstOrDefault(),
            Properties = cls.Members.OfType<PropertyDeclarationSyntax>()
                .Where(IsPublicInstance)
                .Select(p => ToProperty(p, projectNames, packageEntities))
                .ToList()
        };
    }

    private static bool IsPublicInstance(PropertyDeclarationSyntax p) =>
        p.Modifiers.Any(m => m.IsKind(SyntaxKind.PublicKeyword)) && !p.Modifiers.Any(m => m.IsKind(SyntaxKind.StaticKeyword));

    private static DomainProperty ToProperty(
        PropertyDeclarationSyntax p, HashSet<string> projectNames, ISet<string> packageEntities)
    {
        var (item, many) = ItemType(p.Type);
        string? target = null;
        string? origin = null;
        if (projectNames.Contains(item)) { target = item; origin = ModuleOrigin.Project; }
        else if (packageEntities.Contains(item)) { target = item; origin = ModuleOrigin.Package; }
        return new DomainProperty(p.Identifier.Text, p.Type.ToString(), many, target, origin);
    }

    /// <summary>The element type of a collection property, or the type itself, without nullability.</summary>
    private static (string Name, bool Many) ItemType(TypeSyntax type)
    {
        if (type is NullableTypeSyntax nullable) return ItemType(nullable.ElementType);
        if (type is ArrayTypeSyntax array) return (ItemType(array.ElementType).Name, true);
        if (type is GenericNameSyntax g && CollectionTypes.Contains(g.Identifier.Text) && g.TypeArgumentList.Arguments.Count == 1)
            return (ItemType(g.TypeArgumentList.Arguments[0]).Name, true);
        return (SimpleName(type), false);
    }

    private static IEnumerable<DomainRelation> RelationsOf(
        DomainEntity entity, HashSet<string> projectNames, ISet<string> packageEntities)
    {
        foreach (var p in entity.Properties.Where(p => p.Target != null))
            yield return new DomainRelation(entity.Name, p.Target!, "Association", p.Name, p.Many, p.TargetOrigin!);

        var baseName = entity.BaseType == null ? null : StripArity(entity.BaseType);
        if (baseName != null && projectNames.Contains(baseName))
            yield return new DomainRelation(entity.Name, baseName, "Inheritance", null, false, ModuleOrigin.Project);
        else if (baseName != null && packageEntities.Contains(baseName))
            yield return new DomainRelation(entity.Name, baseName, "Inheritance", null, false, ModuleOrigin.Package);
    }

    private static string StripArity(string name)
    {
        var tick = name.IndexOf('<');
        return tick < 0 ? name : name[..tick];
    }

    private static string SimpleName(TypeSyntax type) => type switch
    {
        QualifiedNameSyntax q => SimpleName(q.Right),
        GenericNameSyntax g => g.Identifier.Text,
        IdentifierNameSyntax i => i.Identifier.Text,
        _ => type.ToString()
    };
}
