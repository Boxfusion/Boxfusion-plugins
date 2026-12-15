namespace SheshaExplorer;

using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Text;

/// <summary>
/// Holds the workspace/solution produced by <see cref="RoslynSourceAnalyzer.Analyze"/>
/// and an index from graph Node.Id to the Roslyn symbol that produced it, so a later
/// workstream can go from a graph node back to real source (location, doc comments, etc.)
/// without re-parsing anything.
/// </summary>
public class RoslynContext
{
    private readonly Dictionary<string, ISymbol> _symbols;

    public Solution Solution { get; }

    public RoslynContext(Solution solution, Dictionary<string, ISymbol> symbols)
    {
        Solution = solution;
        _symbols = symbols;
    }

    /// <summary>
    /// Resolves a graph Node.Id (e.g. "My.Ns.FooAppService.BarAsync") back to the
    /// Roslyn symbol declared for it. Returns null rather than guessing when the
    /// id was never indexed (e.g. synthetic "perm:" nodes).
    /// </summary>
    public ISymbol? ResolveSymbol(string nodeId) =>
        _symbols.TryGetValue(nodeId, out var symbol) ? symbol : null;
}

/// <summary>
/// Roslyn-syntax equivalent of <see cref="Reflector"/>. Reflector reflects compiled
/// DLLs; this analyzer reads raw .cs source with an AdhocWorkspace, so it works even
/// when the project hasn't been (or can't be) built — no MSBuildLocator, no MSBuild,
/// no Visual Studio required.
///
/// Classification, smell-detection, and name-matching heuristics are intentionally
/// kept in lockstep with Reflector so the two analysis paths agree; the one
/// deliberate improvement is Controllers: instead of a single class-level node, every
/// action method that carries an Http verb attribute becomes its own ApiEndpoint node.
/// </summary>
public static class RoslynSourceAnalyzer
{
    private static readonly string[] GenericNames =
        ["get", "set", "do", "run", "handle", "process", "execute",
         "perform", "update", "manage", "check", "validate", "init",
         "start", "stop", "load", "save", "create", "delete"];

    public static (Graph graph, List<Reflector.SmellReport> smells, RoslynContext context) Analyze(
        string sourcePath, string? namespacePrefix, string? dllPathForMetadata)
    {
        var graph       = new Graph();
        var smells      = new List<Reflector.SmellReport>();
        var symbolIndex = new Dictionary<string, ISymbol>();

        var files      = FindSourceFiles(sourcePath);
        var references = BuildMetadataReferences(dllPathForMetadata);

        // AdhocWorkspace, not MSBuildWorkspace: builds an in-memory project from
        // raw source + a hand-assembled reference set. No MSBuildLocator, no
        // installed MSBuild/Visual Studio needed.
        var workspace   = new AdhocWorkspace();
        var projectId   = ProjectId.CreateNewId("SheshaExplorerAnalysis");
        var projectInfo = ProjectInfo.Create(
            projectId,
            VersionStamp.Create(),
            "SheshaExplorerAnalysis",
            "SheshaExplorerAnalysis",
            LanguageNames.CSharp,
            compilationOptions: new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary),
            metadataReferences: references);

        var solution = workspace.CurrentSolution.AddProject(projectInfo);

        foreach (var file in files)
        {
            string text;
            try { text = File.ReadAllText(file); }
            catch { continue; } // unreadable file — skip, don't abort the whole run

            var docId = DocumentId.CreateNewId(projectId);
            solution = solution.AddDocument(docId, Path.GetFileName(file), SourceText.From(text), filePath: file);
        }

        var project = solution.GetProject(projectId)!;

        foreach (var document in project.Documents)
        {
            SyntaxNode? root;
            SemanticModel? semanticModel;
            try
            {
                root          = document.GetSyntaxRootAsync().GetAwaiter().GetResult();
                semanticModel = document.GetSemanticModelAsync().GetAwaiter().GetResult();
            }
            catch
            {
                continue; // a single bad document must not abort the whole analysis
            }
            if (root == null || semanticModel == null) continue;

            foreach (var classDecl in root.DescendantNodes().OfType<ClassDeclarationSyntax>())
            {
                try
                {
                    ProcessClass(classDecl, semanticModel, graph, smells, symbolIndex, namespacePrefix);
                }
                catch
                {
                    // skip classes that fail to classify/process due to missing
                    // metadata or unusual syntax — keep going, mirrors Reflector's
                    // per-type try/catch around ProcessType.
                }
            }
        }

        AddNameMatchingEdges(graph);

        var context = new RoslynContext(solution, symbolIndex);
        return (graph, smells, context);
    }

    // ── File discovery ───────────────────────────────────────────────────────

    /// <summary>Lists the .cs files under a folder, skipping bin and obj. Shared with the module scan.</summary>
    public static List<string> FindSourceFiles(string sourcePath)
    {
        var results = new List<string>();
        if (!Directory.Exists(sourcePath)) return results;

        foreach (var file in Directory.EnumerateFiles(sourcePath, "*.cs", SearchOption.AllDirectories))
        {
            var segments = file.Split('/', '\\');
            if (segments.Any(s =>
                    s.Equals("bin", StringComparison.OrdinalIgnoreCase) ||
                    s.Equals("obj", StringComparison.OrdinalIgnoreCase)))
                continue;

            results.Add(file);
        }
        return results;
    }

    // ── Metadata references ──────────────────────────────────────────────────

    private static List<MetadataReference> BuildMetadataReferences(string? dllPathForMetadata)
    {
        var seen       = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var references = new List<MetadataReference>();

        void AddRef(string path)
        {
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) return;
            var full = Path.GetFullPath(path);
            if (!seen.Add(full)) return;
            try { references.Add(MetadataReference.CreateFromFile(full)); }
            catch { /* skip DLLs that fail to load as a reference */ }
        }

        // BCL: `object` itself, plus every System.*/netstandard/mscorlib DLL next to
        // it. Reliably resolves object, base attribute types, and basic BCL types
        // without requiring a specific facade assembly to exist.
        AddRef(typeof(object).Assembly.Location);
        var coreDir = Path.GetDirectoryName(typeof(object).Assembly.Location);
        if (!string.IsNullOrEmpty(coreDir) && Directory.Exists(coreDir))
        {
            foreach (var dll in Directory.GetFiles(coreDir, "System.*.dll")) AddRef(dll);
            foreach (var dll in Directory.GetFiles(coreDir, "netstandard.dll")) AddRef(dll);
            foreach (var dll in Directory.GetFiles(coreDir, "mscorlib.dll")) AddRef(dll);
        }

        // Best-effort: every DLL in the compiled-output folder, if one was given.
        // A single bad DLL must never abort the whole analysis.
        if (!string.IsNullOrEmpty(dllPathForMetadata) && Directory.Exists(dllPathForMetadata))
        {
            foreach (var dll in Directory.GetFiles(dllPathForMetadata, "*.dll")) AddRef(dll);
        }

        return references;
    }

    // ── Classification (mirrors Reflector.ClassifyType) ──────────────────────

    private static void ProcessClass(
        ClassDeclarationSyntax classDecl,
        SemanticModel semanticModel,
        Graph graph,
        List<Reflector.SmellReport> smells,
        Dictionary<string, ISymbol> symbolIndex,
        string? namespacePrefix)
    {
        INamedTypeSymbol? symbol = null;
        try { symbol = semanticModel.GetDeclaredSymbol(classDecl); }
        catch { /* best-effort semantic resolution — fall back to syntax-only hints */ }

        var className = classDecl.Identifier.Text;
        var ns         = GetNamespace(classDecl, symbol);

        if (namespacePrefix != null &&
            !ns.StartsWith(namespacePrefix, StringComparison.OrdinalIgnoreCase))
            return;

        var fullName           = string.IsNullOrEmpty(ns) ? className : $"{ns}.{className}";
        var hints              = CollectTypeHints(classDecl, symbol);
        var hasEntityAttribute = HasAttribute(classDecl.AttributeLists, "Entity");

        var nodeType = Classify(className, hints, hasEntityAttribute);
        if (nodeType == null) return;

        switch (nodeType.Value)
        {
            case NodeType.AppServiceMethod:
                ProcessAppServiceMethods(classDecl, semanticModel, fullName, ns, graph, smells, symbolIndex);
                break;
            case NodeType.DomainEntity:
                ProcessDomainEntity(classDecl, symbol, fullName, className, ns, graph, symbolIndex);
                break;
            case NodeType.Repository:
                ProcessRepository(classDecl, symbol, fullName, className, ns, graph, symbolIndex);
                break;
            case NodeType.ApiEndpoint:
                // Deliberate improvement over the reflection path: one node per
                // action method instead of one node for the whole controller.
                ProcessControllerActions(classDecl, semanticModel, fullName, ns, graph, smells, symbolIndex);
                break;
            case NodeType.PermissionCheck:
                ProcessPermissionClass(classDecl, symbol, fullName, className, ns, graph, symbolIndex);
                break;
        }
    }

    private static NodeType? Classify(string className, HashSet<string> hints, bool hasEntityAttribute)
    {
        if (hints.Contains("ApplicationService") ||
            hints.Contains("IApplicationService") ||
            className.EndsWith("AppService", StringComparison.Ordinal))
            return NodeType.AppServiceMethod;

        if (hints.Contains("Entity") ||
            hints.Contains("FullAuditedEntity") ||
            hints.Contains("CreationAuditedEntity") ||
            hints.Contains("AuditedEntity") ||
            hasEntityAttribute)
            return NodeType.DomainEntity;

        if (className.StartsWith("IRepository", StringComparison.Ordinal) ||
            className.EndsWith("Repository", StringComparison.Ordinal) ||
            hints.Any(h => h.StartsWith("IRepository", StringComparison.Ordinal)))
            return NodeType.Repository;

        if (className.EndsWith("Controller", StringComparison.Ordinal))
            return NodeType.ApiEndpoint;

        if (className.EndsWith("PermissionNames", StringComparison.Ordinal) ||
            className.EndsWith("Permissions", StringComparison.Ordinal))
            return NodeType.PermissionCheck;

        return null;
    }

    /// <summary>
    /// Base-type/interface name hints for classification. Combines the immediate
    /// syntactic base list (works even when the base type lives in an assembly we
    /// don't have metadata for — the whole point of analyzing bare source) with
    /// the resolved semantic base/interface chain when available (catches indirect
    /// ancestry, e.g. Foo : Bar where Bar : Entity&lt;Guid&gt;).
    /// </summary>
    private static HashSet<string> CollectTypeHints(ClassDeclarationSyntax classDecl, INamedTypeSymbol? symbol)
    {
        var hints = new HashSet<string>(StringComparer.Ordinal);

        if (classDecl.BaseList != null)
        {
            foreach (var baseType in classDecl.BaseList.Types)
                hints.Add(SimpleTypeName(baseType.Type));
        }

        if (symbol != null)
        {
            try
            {
                var b = symbol.BaseType;
                while (b != null && b.SpecialType != SpecialType.System_Object)
                {
                    hints.Add(b.Name);
                    b = b.BaseType;
                }
            }
            catch { /* incomplete base chain from missing metadata */ }

            try
            {
                foreach (var iface in symbol.AllInterfaces)
                    hints.Add(iface.Name);
            }
            catch { /* missing metadata for an implemented interface */ }
        }

        return hints;
    }

    private static string GetNamespace(ClassDeclarationSyntax classDecl, INamedTypeSymbol? symbol)
    {
        if (symbol?.ContainingNamespace is { IsGlobalNamespace: false } containingNs)
            return containingNs.ToDisplayString();

        var parts = new List<string>();
        SyntaxNode? current = classDecl.Parent;
        while (current != null)
        {
            switch (current)
            {
                case NamespaceDeclarationSyntax nsDecl:
                    parts.Insert(0, nsDecl.Name.ToString());
                    break;
                case FileScopedNamespaceDeclarationSyntax fsNsDecl:
                    parts.Insert(0, fsNsDecl.Name.ToString());
                    break;
            }
            current = current.Parent;
        }
        return string.Join(".", parts);
    }

    // ── Per-classification node builders ──────────────────────────────────────

    private static void ProcessAppServiceMethods(
        ClassDeclarationSyntax classDecl,
        SemanticModel semanticModel,
        string fullName,
        string ns,
        Graph graph,
        List<Reflector.SmellReport> smells,
        Dictionary<string, ISymbol> symbolIndex)
    {
        foreach (var method in classDecl.Members.OfType<MethodDeclarationSyntax>())
        {
            // Skip property accessors (not applicable — Roslyn already models
            // those separately as AccessorDeclarationSyntax) and non-public/static
            // methods, mirroring Reflector's Public|Instance|DeclaredOnly filter.
            if (!IsPublicInstanceMethod(method)) continue;

            var methodName = method.Identifier.Text;
            var id         = $"{fullName}.{methodName}";
            if (graph.GetNode(id) != null) continue; // dedup (e.g. partial classes)

            var verb    = ExtractVerb(method.AttributeLists);
            var sig     = BuildMethodSignature(method);
            var endGoal = EndGoalInferrer.Infer(methodName, verb);

            graph.AddNode(new Node(id, NodeType.AppServiceMethod, methodName, id, ns, sig, endGoal,
                FilePath: method.SyntaxTree.FilePath));
            IndexSymbol(symbolIndex, id, semanticModel, method);

            AddPermissionIfPresent(method.AttributeLists, classDecl.AttributeLists, id, ns, graph);
            RecordSmells(smells, id, methodName, verb, method);
        }
    }

    private static void ProcessDomainEntity(
        ClassDeclarationSyntax classDecl, INamedTypeSymbol? symbol,
        string fullName, string className, string ns,
        Graph graph, Dictionary<string, ISymbol> symbolIndex)
    {
        if (graph.GetNode(fullName) != null) return; // dedup

        var sig = BuildEntitySummary(classDecl);
        graph.AddNode(new Node(fullName, NodeType.DomainEntity, className, fullName, ns, sig, null,
            FilePath: classDecl.SyntaxTree.FilePath));
        if (symbol != null) symbolIndex[fullName] = symbol;
    }

    private static void ProcessRepository(
        ClassDeclarationSyntax classDecl, INamedTypeSymbol? symbol, string fullName, string className, string ns,
        Graph graph, Dictionary<string, ISymbol> symbolIndex)
    {
        if (graph.GetNode(fullName) != null) return; // dedup

        graph.AddNode(new Node(fullName, NodeType.Repository, className, fullName, ns, className, null,
            FilePath: classDecl.SyntaxTree.FilePath));
        if (symbol != null) symbolIndex[fullName] = symbol;
    }

    private static void ProcessControllerActions(
        ClassDeclarationSyntax classDecl,
        SemanticModel semanticModel,
        string fullName,
        string ns,
        Graph graph,
        List<Reflector.SmellReport> smells,
        Dictionary<string, ISymbol> symbolIndex)
    {
        foreach (var method in classDecl.Members.OfType<MethodDeclarationSyntax>())
        {
            var verb = ExtractVerb(method.AttributeLists);
            if (verb == "*") continue; // must carry an explicit Http verb attribute

            var methodName = method.Identifier.Text;
            var id         = $"{fullName}.{methodName}";
            if (graph.GetNode(id) != null) continue;

            var sig     = BuildMethodSignature(method);
            var endGoal = EndGoalInferrer.Infer(methodName, verb);

            graph.AddNode(new Node(id, NodeType.ApiEndpoint, methodName, id, ns, sig, endGoal,
                FilePath: method.SyntaxTree.FilePath));
            IndexSymbol(symbolIndex, id, semanticModel, method);

            AddPermissionIfPresent(method.AttributeLists, classDecl.AttributeLists, id, ns, graph);
            RecordSmells(smells, id, methodName, verb, method);
        }
    }

    private static void ProcessPermissionClass(
        ClassDeclarationSyntax classDecl, INamedTypeSymbol? symbol, string fullName, string className, string ns,
        Graph graph, Dictionary<string, ISymbol> symbolIndex)
    {
        if (graph.GetNode(fullName) != null) return; // dedup

        graph.AddNode(new Node(fullName, NodeType.PermissionCheck, className, fullName, ns, className, null,
            FilePath: classDecl.SyntaxTree.FilePath));
        if (symbol != null) symbolIndex[fullName] = symbol;
    }

    /// <summary>
    /// FIX (permission-detection gap): checks the method's own attributes first,
    /// then falls back to the containing class's attributes — real Shesha
    /// controllers commonly carry a class-level `[AbpAuthorize]` with no
    /// per-method attribute at all (confirmed on a live pd-Telephony
    /// controller), which the method-only check never saw.
    /// </summary>
    private static void AddPermissionIfPresent(
        SyntaxList<AttributeListSyntax> methodAttributeLists,
        SyntaxList<AttributeListSyntax> classAttributeLists,
        string ownerId, string ns, Graph graph)
    {
        var found = ExtractPermission(methodAttributeLists) ?? ExtractPermission(classAttributeLists);
        if (found == null) return;
        var (perm, attrName) = found.Value;

        var permId = $"perm:{perm}";
        if (graph.GetNode(permId) == null)
            graph.AddNode(new Node(permId, NodeType.PermissionCheck, perm, permId, ns, perm, null));

        graph.AddEdge(new Edge(ownerId, permId, RelType.AuthorisedBy,
            perm == "AuthenticatedOnly"
                ? $"[{attrName}] — authentication required, no specific permission string"
                : $"[{attrName}(\"{perm}\")]"));
    }

    private static void RecordSmells(
        List<Reflector.SmellReport> smells, string id, string methodName, string verb,
        MethodDeclarationSyntax method)
    {
        var complexity   = CyclomaticComplexity.Compute(GetMethodBodyNode(method));
        var methodSmells = DetectSmells(methodName, verb, method.ParameterList.Parameters.Count, complexity);
        if (methodSmells.Count > 0)
            smells.Add(new Reflector.SmellReport(id, methodSmells));
    }

    private static void IndexSymbol(
        Dictionary<string, ISymbol> symbolIndex, string id, SemanticModel semanticModel, SyntaxNode node)
    {
        try
        {
            var symbol = semanticModel.GetDeclaredSymbol(node);
            if (symbol != null) symbolIndex[id] = symbol;
        }
        catch { /* best-effort — leave unindexed rather than throwing */ }
    }

    private static SyntaxNode GetMethodBodyNode(MethodDeclarationSyntax method) =>
        (SyntaxNode?)method.Body ?? (SyntaxNode?)method.ExpressionBody ?? method;

    private static bool IsPublicInstanceMethod(MethodDeclarationSyntax method) =>
        method.Modifiers.Any(SyntaxKind.PublicKeyword) &&
        !method.Modifiers.Any(SyntaxKind.StaticKeyword);

    // ── Signature / summary rendering ─────────────────────────────────────────

    private static string BuildMethodSignature(MethodDeclarationSyntax method)
    {
        var parms = method.ParameterList.Parameters.Select(p =>
            $"{(p.Type?.ToString() ?? "?")} {p.Identifier.Text}");
        return $"{method.ReturnType} {method.Identifier.Text}({string.Join(", ", parms)})";
    }

    private static string BuildEntitySummary(ClassDeclarationSyntax classDecl)
    {
        var props = classDecl.Members
            .OfType<PropertyDeclarationSyntax>()
            .Where(p => p.Modifiers.Any(SyntaxKind.PublicKeyword))
            .Take(8)
            .Select(p => $"{p.Type} {p.Identifier.Text}");
        return string.Join(", ", props);
    }

    // ── Attribute helpers ──────────────────────────────────────────────────────

    private static string SimpleTypeName(TypeSyntax type) => type switch
    {
        QualifiedNameSyntax q => SimpleTypeName(q.Right),
        SimpleNameSyntax s    => s.Identifier.Text,
        _                     => type.ToString()
    };

    private static bool NameMatches(string simpleName, string shortName) =>
        string.Equals(simpleName, shortName, StringComparison.Ordinal) ||
        string.Equals(simpleName, shortName + "Attribute", StringComparison.Ordinal);

    private static bool HasAttribute(SyntaxList<AttributeListSyntax> attributeLists, string shortName) =>
        attributeLists.SelectMany(al => al.Attributes)
            .Any(a => NameMatches(SimpleTypeName(a.Name), shortName));

    private static string ExtractVerb(SyntaxList<AttributeListSyntax> attributeLists)
    {
        var names = attributeLists.SelectMany(al => al.Attributes)
            .Select(a => SimpleTypeName(a.Name))
            .ToList();

        bool Has(string s) => names.Any(n => NameMatches(n, s));

        if (Has("HttpPost"))   return "POST";
        if (Has("HttpGet"))    return "GET";
        if (Has("HttpPut"))    return "PUT";
        if (Has("HttpDelete")) return "DELETE";
        if (Has("HttpPatch"))  return "PATCH";
        return "*";
    }

    /// <summary>
    /// Recognises ShaAuthorize, Authorize, and AbpAuthorize. A bare attribute
    /// with no constructor argument (e.g. a class-level `[AbpAuthorize]` that
    /// only requires authentication, no specific permission) returns the
    /// sentinel "AuthenticatedOnly" instead of null, so it's still recorded as
    /// a real permission check rather than silently treated as "none found".
    /// </summary>
    private static (string Value, string AttributeName)? ExtractPermission(
        SyntaxList<AttributeListSyntax> attributeLists)
    {
        foreach (var attr in attributeLists.SelectMany(al => al.Attributes))
        {
            var n = SimpleTypeName(attr.Name);
            if (!NameMatches(n, "ShaAuthorize") && !NameMatches(n, "Authorize") &&
                !NameMatches(n, "AbpAuthorize")) continue;

            var arg = attr.ArgumentList?.Arguments.FirstOrDefault();
            if (arg == null) return ("AuthenticatedOnly", n);

            if (arg.Expression is LiteralExpressionSyntax lit &&
                lit.IsKind(SyntaxKind.StringLiteralExpression))
                return (lit.Token.ValueText, n);

            return (arg.Expression.ToString().Trim('"'), n);
        }
        return null;
    }

    // ── Smell detection (mirrors Reflector.DetectSmells, plus complexity) ────

    private static List<string> DetectSmells(string name, string verb, int paramCount, int complexity)
    {
        var result = new List<string>();
        var lower  = name.ToLowerInvariant();

        if (GenericNames.Contains(lower))
            result.Add($"Generic name '{name}' — too vague to reveal intent");

        if (verb == "GET" &&
            new[] { "update", "delete", "remove", "complete", "process", "set" }
                .Any(lower.Contains))
            result.Add($"CQS violation: GET endpoint '{name}' has a mutating name");

        if (verb == "POST" &&
            new[] { "get", "list", "search", "find", "fetch" }.Any(lower.Contains))
            result.Add($"CQS violation: POST endpoint '{name}' looks like a query");

        if (paramCount > 5)
            result.Add($"Too many parameters ({paramCount}) — consider an input DTO");

        if (complexity > 10)
            result.Add($"High cyclomatic complexity ({complexity}) — consider decomposing this method");

        return result;
    }

    // ── Name-matching edges (mirrors Reflector.AddNameMatchingEdges) ─────────
    // Reflector's version is private, so the exact same heuristic is
    // reproduced here rather than invented anew — consistency between the two
    // analysis paths matters more than fixing this heuristic (tracked separately).

    private static void AddNameMatchingEdges(Graph graph)
    {
        var services = graph.AllNodes
            .Where(n => n.Type == NodeType.AppServiceMethod)
            .ToList();
        var entities = graph.AllNodes
            .Where(n => n.Type == NodeType.DomainEntity)
            .ToList();

        foreach (var svc in services)
        {
            var classSegment = svc.FullName
                .Split('.')
                .SkipLast(1)
                .LastOrDefault() ?? "";
            var entityHint = classSegment
                .Replace("AppService", "")
                .TrimEnd('s');

            if (entityHint.Length < 4) continue;

            foreach (var entity in entities)
            {
                if (entity.Name.Contains(entityHint, StringComparison.OrdinalIgnoreCase) ||
                    entityHint.Contains(entity.Name, StringComparison.OrdinalIgnoreCase))
                {
                    if (!graph.EdgeExists(svc.Id, entity.Id, RelType.SharedType))
                        graph.AddEdge(new Edge(
                            svc.Id, entity.Id,
                            RelType.SharedType,
                            $"name-match: {entityHint} ~ {entity.Name}"));
                }
            }
        }
    }
}
