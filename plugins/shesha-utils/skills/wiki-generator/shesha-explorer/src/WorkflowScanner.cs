namespace SheshaExplorer;

using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

/// <summary>
/// Syntax-only scan for Shesha workflow definitions: classes deriving WorkflowDefinition,
/// the ServiceTask classes that act on their instance entity, and the status enums those
/// tasks set. This gives each workflow's shape and possible statuses; the real BPMN steps
/// (user tasks, gateways, roles) live in the database and are not read here.
/// </summary>
public static class WorkflowScanner
{
    private const string DefinitionBase = "WorkflowDefinition";
    private const string ServiceTaskBase = "ServiceTask";
    private const string StatusProperty = "SubStatus";

    private record RawDefinition(string FilePath, WorkflowDefinitionInfo Info);
    private record RawTask(string FilePath, ServiceTaskInfo Info);

    /// <summary>Scans the files and assembles one entry per workflow definition.</summary>
    /// <param name="files">Absolute .cs paths.</param>
    /// <param name="projectOf">Maps a file path to the owning project name, or null.</param>
    public static WorkflowReport Scan(IEnumerable<string> files, Func<string, string?> projectOf)
    {
        var definitions = new List<RawDefinition>();
        var tasks = new List<RawTask>();
        var classProps = new Dictionary<string, Dictionary<string, string>>();
        var enums = new Dictionary<string, List<StatusValue>>();

        foreach (var file in files)
        {
            SyntaxNode root;
            try { root = CSharpSyntaxTree.ParseText(File.ReadAllText(file)).GetRoot(); }
            catch { continue; } // unreadable file: skip

            foreach (var e in root.DescendantNodes().OfType<EnumDeclarationSyntax>())
                enums[e.Identifier.Text] = ReadEnum(e);
            foreach (var c in root.DescendantNodes().OfType<ClassDeclarationSyntax>())
                Collect(c, file, definitions, tasks, classProps);
        }

        return Assemble(definitions, tasks, classProps, enums, projectOf);
    }

    private static void Collect(
        ClassDeclarationSyntax cls, string file, List<RawDefinition> definitions,
        List<RawTask> tasks, Dictionary<string, Dictionary<string, string>> classProps)
    {
        classProps[cls.Identifier.Text] = cls.Members.OfType<PropertyDeclarationSyntax>()
            .GroupBy(p => p.Identifier.Text)
            .ToDictionary(g => g.Key, g => g.First().Type.ToString());

        var bases = cls.BaseList?.Types.Select(t => t.Type).ToList() ?? new List<TypeSyntax>();
        if (bases.Any(b => SimpleName(b) == DefinitionBase))
            definitions.Add(new RawDefinition(file, ToDefinition(cls)));

        var taskBase = bases.OfType<GenericNameSyntax>().FirstOrDefault(b => b.Identifier.Text == ServiceTaskBase);
        if (taskBase?.TypeArgumentList.Arguments.Count == 2)
            tasks.Add(new RawTask(file, ToTask(cls, taskBase)));
    }

    private static WorkflowDefinitionInfo ToDefinition(ClassDeclarationSyntax cls) => new()
    {
        ClassName = cls.Identifier.Text,
        DisplayName = AttributeText(cls, "Display", "Name"),
        Discriminator = AttributeText(cls, "DiscriminatorValue", null),
        InstanceEntity = cls.DescendantNodes().OfType<ObjectCreationExpressionSyntax>()
            .Select(o => SimpleName(o.Type)).FirstOrDefault()
    };

    private static ServiceTaskInfo ToTask(ClassDeclarationSyntax cls, GenericNameSyntax taskBase) => new()
    {
        ClassName = cls.Identifier.Text,
        DisplayName = AttributeText(cls, "Display", "Name"),
        InstanceEntity = SimpleName(taskBase.TypeArgumentList.Arguments[0]),
        ArgumentsType = SimpleName(taskBase.TypeArgumentList.Arguments[1]),
        ArgumentsId = AttributeText(cls, "ServiceTaskArguments", null)
    };

    private static WorkflowReport Assemble(
        List<RawDefinition> definitions, List<RawTask> tasks,
        Dictionary<string, Dictionary<string, string>> classProps,
        Dictionary<string, List<StatusValue>> enums, Func<string, string?> projectOf)
    {
        var report = new WorkflowReport();
        foreach (var t in tasks)
            t.Info.StatusEnum = StatusEnumOf(t.Info.ArgumentsType, classProps, enums);

        foreach (var d in definitions.OrderBy(d => d.Info.ClassName))
        {
            var info = d.Info;
            info.Project = projectOf(d.FilePath) ?? "";
            info.ServiceTasks = tasks.Where(t => t.Info.InstanceEntity == info.InstanceEntity)
                .Select(t => t.Info).OrderBy(t => t.ClassName).ToList();
            info.StatusEnum = info.ServiceTasks.Select(t => t.StatusEnum).FirstOrDefault(s => s != null);
            if (info.StatusEnum != null) info.Statuses = enums[info.StatusEnum];
            report.Definitions.Add(info);
        }

        report.Notes.Add(
            "Steps shown come from the status enum in code, in value order. The BPMN steps, user tasks, " +
            "gateways, roles and send-back routes are stored in the database and were not loaded.");
        return report;
    }

    /// <summary>The enum type of the arguments class's SubStatus (or any source enum) property.</summary>
    private static string? StatusEnumOf(
        string argsType, Dictionary<string, Dictionary<string, string>> classProps,
        Dictionary<string, List<StatusValue>> enums)
    {
        if (!classProps.TryGetValue(argsType, out var props)) return null;
        if (props.TryGetValue(StatusProperty, out var named) && enums.ContainsKey(named.TrimEnd('?'))) return named.TrimEnd('?');
        return props.Values.Select(v => v.TrimEnd('?')).FirstOrDefault(enums.ContainsKey);
    }

    private static List<StatusValue> ReadEnum(EnumDeclarationSyntax e)
    {
        var values = new List<StatusValue>();
        long next = 0;
        foreach (var m in e.Members)
        {
            var literal = m.EqualsValue?.Value as LiteralExpressionSyntax;
            if (literal != null && long.TryParse(literal.Token.ValueText, out var parsed)) next = parsed;
            values.Add(new StatusValue(m.Identifier.Text, next));
            next++;
        }
        return values.OrderBy(v => v.Value).ToList();
    }

    /// <summary>First string argument (or the named argument) of an attribute on the class.</summary>
    private static string? AttributeText(ClassDeclarationSyntax cls, string attribute, string? namedArgument)
    {
        var attr = cls.AttributeLists.SelectMany(l => l.Attributes)
            .FirstOrDefault(a => SimpleName(a.Name) == attribute);
        var args = attr?.ArgumentList?.Arguments;
        var arg = namedArgument == null
            ? args?.FirstOrDefault(a => a.NameEquals == null)
            : args?.FirstOrDefault(a => a.NameEquals?.Name.Identifier.Text == namedArgument);
        return (arg?.Expression as LiteralExpressionSyntax)?.Token.ValueText;
    }

    private static string SimpleName(SyntaxNode node) => node switch
    {
        QualifiedNameSyntax q => SimpleName(q.Right),
        GenericNameSyntax g => g.Identifier.Text,
        IdentifierNameSyntax i => i.Identifier.Text,
        _ => node.ToString()
    };
}
