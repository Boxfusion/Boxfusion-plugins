namespace SheshaExplorer;

using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;

/// <summary>Module classes and entity types found in one assembly.</summary>
public record AssemblyScan(string Name, List<ModuleDecl> Modules, List<(string Name, string Namespace)> Entities);

/// <summary>
/// Lists the module classes (with their [DependsOn] targets) and the entity types in a
/// compiled assembly by reading its metadata only. Nothing is loaded or executed, so a
/// package DLL with missing dependencies is still readable.
/// </summary>
public static class PackageAssemblyInspector
{
    private const int MaxBaseDepth = 20;
    private const string EntityAttribute = "EntityAttribute";
    private const string DependsOnAttribute = "DependsOnAttribute";
    private static readonly string[] ModuleBases = ["SheshaModule", "AbpModule", "SheshaSubModule"];

    /// <summary>Reads one DLL; returns null when it is not a managed assembly.</summary>
    /// <param name="dllPath">Path to the assembly.</param>
    /// <param name="origin">ModuleOrigin value to stamp on the modules found.</param>
    public static AssemblyScan? Inspect(string dllPath, string origin)
    {
        try
        {
            using var stream = File.OpenRead(dllPath);
            using var pe = new PEReader(stream);
            if (!pe.HasMetadata) return null;
            return Read(pe.GetMetadataReader(), origin);
        }
        catch (Exception ex)
        {
            // Native or unreadable file: skip it, but say so instead of silently dropping modules.
            Console.Error.WriteLine($"  [WARN] Could not inspect {Path.GetFileName(dllPath)}: {ex.GetType().Name}: {ex.Message}");
            return null;
        }
    }

    private static AssemblyScan Read(MetadataReader md, string origin)
    {
        var asmName = md.GetString(md.GetAssemblyDefinition().Name);
        var modules = new List<ModuleDecl>();
        var entities = new List<(string, string)>();

        foreach (var handle in md.TypeDefinitions)
        {
            var td = md.GetTypeDefinition(handle);
            if (!IsPlainClass(md, td)) continue;

            var name = md.GetString(td.Name);
            var ns = md.GetString(td.Namespace);
            var bases = BaseNames(md, td);

            if (bases.Any(b => ModuleBases.Contains(StripArity(b))))
                modules.Add(new ModuleDecl(name, ns, null, DependsOn(md, td), asmName, origin));
            else if (IsEntity(md, td, bases))
                entities.Add((name, ns));
        }
        return new AssemblyScan(asmName, modules, entities);
    }

    private static bool IsPlainClass(MetadataReader md, TypeDefinition td)
    {
        var attrs = td.Attributes;
        return td.GetDeclaringType().IsNil
               && (attrs & System.Reflection.TypeAttributes.Interface) == 0
               && (attrs & System.Reflection.TypeAttributes.Abstract) == 0
               && td.GetGenericParameters().Count == 0
               && !md.GetString(td.Name).StartsWith('<');
    }

    private static bool IsEntity(MetadataReader md, TypeDefinition td, List<string> bases) =>
        HasAttribute(md, td, EntityAttribute) ||
        bases.Any(b => StripArity(b).EndsWith("Entity", StringComparison.Ordinal));

    private static bool HasAttribute(MetadataReader md, TypeDefinition td, string attributeName) =>
        td.GetCustomAttributes().Any(h => AttributeTypeName(md, md.GetCustomAttribute(h)) == attributeName);

    private static string AttributeTypeName(MetadataReader md, CustomAttribute attr)
    {
        switch (attr.Constructor.Kind)
        {
            case HandleKind.MemberReference:
                var member = md.GetMemberReference((MemberReferenceHandle)attr.Constructor);
                return TypeName(md, member.Parent);
            case HandleKind.MethodDefinition:
                var method = md.GetMethodDefinition((MethodDefinitionHandle)attr.Constructor);
                return TypeName(md, method.GetDeclaringType());
            default:
                return "";
        }
    }

    private static string TypeName(MetadataReader md, EntityHandle handle) => handle.Kind switch
    {
        HandleKind.TypeReference => md.GetString(md.GetTypeReference((TypeReferenceHandle)handle).Name),
        HandleKind.TypeDefinition => md.GetString(md.GetTypeDefinition((TypeDefinitionHandle)handle).Name),
        HandleKind.TypeSpecification => GenericBaseName(md, (TypeSpecificationHandle)handle),
        _ => ""
    };

    /// <summary>Resolves Foo&lt;T&gt; (a TypeSpecification) to the name of Foo.</summary>
    private static string GenericBaseName(MetadataReader md, TypeSpecificationHandle handle)
    {
        var reader = md.GetBlobReader(md.GetTypeSpecification(handle).Signature);
        if (reader.ReadSignatureTypeCode() != SignatureTypeCode.GenericTypeInstance) return "";
        reader.ReadByte(); // CLASS or VALUETYPE marker
        return TypeName(md, reader.ReadTypeHandle());
    }

    /// <summary>Names of every base class up the chain, following in-assembly parents.</summary>
    private static List<string> BaseNames(MetadataReader md, TypeDefinition td)
    {
        var names = new List<string>();
        var current = td.BaseType;
        for (var depth = 0; depth < MaxBaseDepth && !current.IsNil; depth++)
        {
            names.Add(TypeName(md, current));
            if (current.Kind != HandleKind.TypeDefinition) break;
            current = md.GetTypeDefinition((TypeDefinitionHandle)current).BaseType;
        }
        return names;
    }

    private static string StripArity(string name)
    {
        var tick = name.IndexOf('`');
        return tick < 0 ? name : name[..tick];
    }

    private static List<string> DependsOn(MetadataReader md, TypeDefinition td)
    {
        var result = new List<string>();
        foreach (var h in td.GetCustomAttributes())
        {
            var attr = md.GetCustomAttribute(h);
            if (AttributeTypeName(md, attr) != DependsOnAttribute) continue;

            result.AddRange(ReadTypeArray(md.GetBlobReader(attr.Value)).Select(ClassNameOf));
        }
        return result.Where(n => n.Length > 0).Distinct().ToList();
    }

    /// <summary>
    /// Reads the blob of [DependsOn(params Type[])] by hand: prolog 0x0001, an Int32
    /// element count, then one serialized type name per element. Other attributes are
    /// never decoded, so unusual named arguments elsewhere cannot break the scan.
    /// </summary>
    private static List<string> ReadTypeArray(BlobReader reader)
    {
        var names = new List<string>();
        if (reader.Length < 6 || reader.ReadUInt16() != 1) return names;

        var count = reader.ReadInt32();
        for (var i = 0; i < count && reader.RemainingBytes > 0; i++)
        {
            var name = reader.ReadSerializedString();
            if (name != null) names.Add(name);
        }
        return names;
    }

    /// <summary>Turns "Ns.Type, Assembly, Version=..." into "Type".</summary>
    private static string ClassNameOf(string? serialized)
    {
        if (string.IsNullOrEmpty(serialized)) return "";
        var typePart = serialized.Split(',')[0];
        return typePart[(typePart.LastIndexOf('.') + 1)..];
    }

}
