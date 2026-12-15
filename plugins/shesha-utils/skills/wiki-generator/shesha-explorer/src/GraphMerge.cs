namespace SheshaExplorer;

/// <summary>
/// Combines a Roslyn source-path pass and a reflection dll-path pass into one
/// graph that's richer than either alone.
///
/// Source-path is the base: it already has finer controller-action
/// granularity than reflection (one node per action method, not one per
/// controller class — see Reflect.cs's ProcessType, whose non-AppService
/// branch never loops a type's methods at all) and better permission
/// detection (walks method- then class-level attributes on every action it
/// finds; the reflection path only extracts permissions for AppService
/// methods, never for Controllers). Reflection then contributes anything it
/// found that source parsing didn't — real compiled metadata occasionally
/// resolves a base type or property that source-only parsing can't when a
/// referenced assembly isn't available to give it semantic information.
/// </summary>
public static class GraphMerge
{
    public static (Graph graph, List<Reflector.SmellReport> smells) Combine(
        Graph sourceGraph, List<Reflector.SmellReport> sourceSmells,
        Graph dllGraph, List<Reflector.SmellReport> dllSmells)
    {
        var combined = new Graph();

        // Source-path nodes are the base.
        foreach (var node in sourceGraph.AllNodes)
            combined.AddNode(node);

        // Add anything reflection found that source-path didn't (by Id).
        foreach (var node in dllGraph.AllNodes)
        {
            if (combined.GetNode(node.Id) != null) continue;
            combined.AddNode(node);
        }

        // Union of edges from both passes, de-duplicated on (from, to, rel).
        foreach (var edge in sourceGraph.AllEdges.Concat(dllGraph.AllEdges))
        {
            if (combined.EdgeExists(edge.From, edge.To, edge.Rel)) continue;
            combined.AddEdge(edge);
        }

        // Merge smells per node into ONE SmellReport per node id — never two
        // separate entries for the same node. Export.cs looks smells up with
        // FirstOrDefault(s => s.NodeId == nodeId), so two entries for the same
        // node would silently hide whichever pass's issues came second.
        var issuesByNode = new Dictionary<string, List<string>>();
        foreach (var report in sourceSmells.Concat(dllSmells))
        {
            if (!issuesByNode.TryGetValue(report.NodeId, out var issues))
                issuesByNode[report.NodeId] = issues = [];
            foreach (var issue in report.Smells)
                if (!issues.Contains(issue))
                    issues.Add(issue);
        }
        var mergedSmells = issuesByNode
            .Select(kv => new Reflector.SmellReport(kv.Key, kv.Value))
            .ToList();

        return (combined, mergedSmells);
    }
}
