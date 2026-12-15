namespace SheshaExplorer;

using System.Text.Json;
using System.Text.Json.Serialization;

public static class Exporter
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        WriteIndented        = true,
        Converters           = { new JsonStringEnumConverter() },
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    // ── Composite risk score ──────────────────────────────────────────────
    // Raw data only — interpretation is left to the agent and the HTML explorer.
    //
    // Formula: coupling × (1 + 0.3 × smellCount) × hotspotMultiplier
    //   hotspotMultiplier = 1.5 if couplingScore >= 3.0, else 1.0
    //   isDead penalty   = -0.5 (dead nodes are lower priority to explain)
    //
    // Scale: 0.0 – ~12.0 in practice. Agent threshold for "expanded docs": >= 4.0
    // This is intentionally simple — a single sortable number per node.

    public static double CompositeRiskScore(
        string nodeId,
        Dictionary<string, double> couplingScores,
        List<Reflector.SmellReport> smells,
        HashSet<string> deadIds,
        double churnMultiplier = 1.0)
    {
        couplingScores.TryGetValue(nodeId, out var coupling);
        var smellCount    = smells.FirstOrDefault(s => s.NodeId == nodeId)?.Smells.Count ?? 0;
        var isHotspot     = coupling >= 3.0;
        var isDead        = deadIds.Contains(nodeId);
        var hotspotMult   = isHotspot ? 1.5 : 1.0;
        var deadPenalty   = isDead ? -0.5 : 0.0;
        var score         = coupling * (1.0 + 0.3 * smellCount) * hotspotMult * churnMultiplier + deadPenalty;
        return Math.Round(Math.Max(0.0, score), 2);
    }

    public static string ToJson(
        Graph graph,
        Dictionary<string, double> couplingScores,
        List<Node> deadNodes,
        List<Reflector.SmellReport> smells,
        // Git repo root to compute a churn multiplier from (see GitChurn.GetMultiplier).
        // Optional and defaulted so the existing call keeps compiling unchanged if a
        // caller doesn't have one; harmless when passed anyway — churn only applies
        // to nodes that actually carry a FilePath (currently: Roslyn source-path
        // nodes only, since reflection has no path back to a .cs file).
        string? repoRoot = null,
        // Modules, packages and per-module entities (needs --source-path); written as a
        // separate top-level "modules" block so graph scores stay unchanged.
        ModuleReport? modules = null,
        // Workflow definitions found in source, with a stub marker for the BPMN steps.
        WorkflowReport? workflows = null,
        // Entity properties and the links between entities, for the domain model page.
        DomainModelReport? domainModel = null)
    {
        var deadIds = deadNodes.Select(n => n.Id).ToHashSet();

        // One git-log lookup per source file (many nodes share a file), cached here.
        var churnByFile = new Dictionary<string, double>();
        double ChurnFor(Node? node)
        {
            if (repoRoot == null || node?.FilePath == null)
                return 1.0;
            if (!churnByFile.TryGetValue(node.FilePath, out var churn))
            {
                churn = GitChurn.GetMultiplier(repoRoot, node.FilePath);
                churnByFile[node.FilePath] = churn;
            }
            return churn;
        }

        // One risk score per node, shared between the per-node output below and
        // the Mean/MaxRiskScore aggregates further down, so both reflect the same
        // number instead of silently drifting apart.
        var riskById = new Dictionary<string, double>();
        foreach (var node in graph.AllNodes)
            riskById[node.Id] = CompositeRiskScore(node.Id, couplingScores, smells, deadIds, ChurnFor(node));

        var output = new ExportRoot
        {
            Modules = modules,
            Workflows = workflows,
            DomainModel = domainModel,
            Nodes = graph.AllNodes
                .OrderBy(n => n.Type)
                .ThenBy(n => n.Namespace)
                .ThenBy(n => n.Name)
                .Select(n =>
                {
                    couplingScores.TryGetValue(n.Id, out var coupling);
                    var smellCount  = smells.FirstOrDefault(s => s.NodeId == n.Id)?.Smells.Count ?? 0;
                    var riskScore   = riskById[n.Id];
                    return new ExportNode
                    {
                        Id            = n.Id,
                        Name          = n.Name,
                        Type          = n.Type.ToString(),
                        Namespace     = n.Namespace,
                        Signature     = n.Signature,
                        EndGoal       = n.EndGoal,
                        CouplingScore = Math.Round(coupling, 2),
                        SmellCount    = smellCount,
                        RiskScore     = riskScore,
                        IsHotspot     = coupling >= 3.0
                    };
                }).ToList(),

            Edges = graph.AllEdges
                .Select(e => new ExportEdge
                {
                    From = e.From,
                    To   = e.To,
                    Rel  = e.Rel.ToString(),
                    Note = e.Note
                }).ToList(),

            DeadCandidates = deadNodes
                .OrderBy(n => n.Type)
                .ThenBy(n => n.Name)
                .Select(n => new ExportDeadNode
                {
                    Id        = n.Id,
                    Name      = n.Name,
                    Type      = n.Type.ToString(),
                    Namespace = n.Namespace,
                    Signature = n.Signature
                }).ToList(),

            Smells = smells
                .Select(s => new ExportSmell
                {
                    NodeId = s.NodeId,
                    Issues = s.Smells
                }).ToList(),

            Summary = new ExportSummary
            {
                TotalNodes          = graph.AllNodes.Count,
                TotalEdges          = graph.AllEdges.Count,
                Hotspots            = couplingScores.Count(s => s.Value >= 3.0),
                DeadCandidates      = deadNodes.Count,
                SmellCount          = smells.Sum(s => s.Smells.Count),
                // Mean risk score across all nodes — agent uses this as baseline:
                // nodes well above MeanRiskScore get expanded documentation
                MeanRiskScore       = graph.AllNodes.Count == 0 ? 0.0 :
                                      Math.Round(graph.AllNodes
                                          .Select(n => riskById[n.Id])
                                          .Average(), 2),
                MaxRiskScore        = graph.AllNodes.Count == 0 ? 0.0 :
                                      Math.Round(graph.AllNodes
                                          .Select(n => riskById[n.Id])
                                          .Max(), 2),
                ByType              = Enum.GetValues<NodeType>()
                                         .ToDictionary(
                                             t => t.ToString(),
                                             t => graph.AllNodes.Count(n => n.Type == t))
            }
        };

        return JsonSerializer.Serialize(output, JsonOpts);
    }

    // ── DTOs ──────────────────────────────────────────────────────────────

    private class ExportRoot
    {
        public ExportSummary        Summary        { get; set; } = new();
        public ModuleReport?        Modules        { get; set; }
        public WorkflowReport?      Workflows      { get; set; }
        public DomainModelReport?   DomainModel    { get; set; }
        public List<ExportNode>     Nodes          { get; set; } = new();
        public List<ExportEdge>     Edges          { get; set; } = new();
        public List<ExportDeadNode> DeadCandidates { get; set; } = new();
        public List<ExportSmell>    Smells         { get; set; } = new();
    }

    private class ExportNode
    {
        public string  Id            { get; set; } = "";
        public string  Name          { get; set; } = "";
        public string  Type          { get; set; } = "";
        public string  Namespace     { get; set; } = "";
        public string  Signature     { get; set; } = "";
        public string? EndGoal       { get; set; }
        public double  CouplingScore { get; set; }
        public int     SmellCount    { get; set; }
        public double  RiskScore     { get; set; }
        public bool    IsHotspot     { get; set; }
    }

    private class ExportEdge
    {
        public string From { get; set; } = "";
        public string To   { get; set; } = "";
        public string Rel  { get; set; } = "";
        public string Note { get; set; } = "";
    }

    private class ExportDeadNode
    {
        public string Id        { get; set; } = "";
        public string Name      { get; set; } = "";
        public string Type      { get; set; } = "";
        public string Namespace { get; set; } = "";
        public string Signature { get; set; } = "";
    }

    private class ExportSmell
    {
        public string       NodeId { get; set; } = "";
        public List<string> Issues { get; set; } = new();
    }

    private class ExportSummary
    {
        public int                     TotalNodes     { get; set; }
        public int                     TotalEdges     { get; set; }
        public int                     Hotspots       { get; set; }
        public int                     DeadCandidates { get; set; }
        public int                     SmellCount     { get; set; }
        public double                  MeanRiskScore  { get; set; }
        public double                  MaxRiskScore   { get; set; }
        public Dictionary<string, int> ByType         { get; set; } = new();
    }
}
