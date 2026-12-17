namespace SheshaExplorer;

using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

/// <summary>A module class found in a .cs file, plus the file it came from.</summary>
public record SourceModule(string FilePath, string ClassName, string Namespace,
    string? FriendlyName, List<string> DependsOn);

/// <summary>What one pass over the repo's source produced.</summary>
public record SourceScan(List<SourceModule> Modules, HashSet<string> Identifiers);

/// <summary>
/// Syntax-only scan of the repo's .cs files for module classes ([DependsOn] plus a
/// SheshaModule / AbpModule base) and for every identifier used, so the report can
/// tell which package entities the repo actually refers to.
/// </summary>
public static class ModuleDeclarationScanner
{
    private static readonly string[] ModuleBases = ["SheshaModule", "AbpModule", "SheshaSubModule"];
    private const string DependsOnAttribute = "DependsOn";
    private const string ModuleInfoType = "SheshaModuleInfo";

    /// <summary>Parses the given source files without any compilation or references.</summary>
    /// <param name="files">Absolute .cs paths.</param>
    /// <returns>The module classes and the set of identifiers seen.</returns>
    public static SourceScan Scan(IEnumerable<string> files)
    {
        var modules = new List<SourceModule>();
        var identifiers = new HashSet<string>(StringComparer.Ordinal);

        foreach (var file in files)
        {
            SyntaxNode root;
            try { root = CSharpSyntaxTree.ParseText(File.ReadAllText(file)).GetRoot(); }
            catch { continue; } // unreadable file — skip

            foreach (var token in root.DescendantTokens().Where(t => t.IsKind(SyntaxKind.IdentifierToken)))
                identifiers.Add(token.ValueText);

            foreach (var cls in root.DescendantNodes().OfType<ClassDeclarationSyntax>())
            {
                if (IsModuleClass(cls)) modules.Add(ToSourceModule(file, cls));
            }
        }
        return new SourceScan(modules, identifiers);
    }

    private static bool IsModuleClass(ClassDeclarationSyntax cls) =>
        cls.BaseList?.Types.Any(t => ModuleBases.Contains(SimpleName(t.Type))) == true;

    private static SourceModule ToSourceModule(string file, ClassDeclarationSyntax cls) =>
        new(file, cls.Identifier.Text, NamespaceOf(cls), FriendlyNameOf(cls), DependsOnOf(cls));

    private static List<string> DependsOnOf(ClassDeclarationSyntax cls) =>
        cls.AttributeLists
            .SelectMany(l => l.Attributes)
            .Where(a => SimpleName(a.Name) == DependsOnAttribute)
            .SelectMany(a => a.ArgumentList?.Arguments ?? default)
            .Select(arg => arg.Expression)
            .OfType<TypeOfExpressionSyntax>()
            .Select(t => SimpleName(t.Type))
            .Distinct()
            .ToList();

    /// <summary>Reads the first string passed to new SheshaModuleInfo("...") in the class.</summary>
    private static string? FriendlyNameOf(ClassDeclarationSyntax cls) =>
        cls.DescendantNodes()
            .OfType<ObjectCreationExpressionSyntax>()
            .Where(o => SimpleName(o.Type) == ModuleInfoType)
            .Select(o => o.ArgumentList?.Arguments.FirstOrDefault()?.Expression)
            .OfType<LiteralExpressionSyntax>()
            .Select(l => l.Token.ValueText)
            .FirstOrDefault();

    private static string NamespaceOf(SyntaxNode node) =>
        node.Ancestors().OfType<BaseNamespaceDeclarationSyntax>().FirstOrDefault()?.Name.ToString() ?? "";

    /// <summary>The rightmost identifier of a possibly qualified or generic name.</summary>
    private static string SimpleName(TypeSyntax type) => type switch
    {
        QualifiedNameSyntax q => SimpleName(q.Right),
        GenericNameSyntax g => g.Identifier.Text,
        IdentifierNameSyntax i => i.Identifier.Text,
        AliasQualifiedNameSyntax a => SimpleName(a.Name),
        _ => type.ToString()
    };

    private static string SimpleName(NameSyntax name) => SimpleName((TypeSyntax)name);
}
