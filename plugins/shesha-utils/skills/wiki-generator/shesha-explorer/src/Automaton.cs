namespace SheshaExplorer;

using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.FindSymbols;

public static class Automaton
{
    public record CAResult(
        Dictionary<string, int> ActivationGen,
        int TotalGenerations
    );

    /// <summary>
    /// Seeds CA from a single node and propagates until fixpoint.
    /// </summary>
    public static CAResult RunFrom(Graph graph, string seedId)
    {
        var activated = new Dictionary<string, int> { [seedId] = 0 };
        var frontier  = new HashSet<string> { seedId };
        int gen       = 0;

        while (frontier.Count > 0)
        {
            gen++;
            var next = new HashSet<string>();

            foreach (var id in frontier)
            {
                foreach (var neighbour in graph.Neighbours(id))
                {
                    if (!activated.ContainsKey(neighbour))
                    {
                        activated[neighbour] = gen;
                        next.Add(neighbour);
                    }
                }
            }

            frontier = next;
        }

        return new CAResult(activated, gen);
    }

    /// <summary>
    /// BUG 4 FIX: only seed from AppService + ApiEndpoint nodes.
    /// Seeding from every node (including DTOs, permissions) was O(n²)
    /// on large graphs and produced misleading coupling scores for
    /// leaf nodes that are not meaningful entry points.
    /// Coupling score = mean activation generation from all entry points.
    /// Higher score = more indirect paths reach this node = higher coupling.
    /// </summary>
    public static Dictionary<string, double> CouplingScores(Graph graph)
    {
        var genLists = new Dictionary<string, List<int>>();

        // Only seed from meaningful entry points
        var seeds = graph.AllNodes
            .Where(n => n.Type is NodeType.ApiEndpoint
                              or NodeType.AppServiceMethod)
            .Select(n => n.Id)
            .ToList();

        if (seeds.Count == 0)
        {
            // Fallback: seed from everything if no entry points found
            seeds = graph.AllNodes.Select(n => n.Id).ToList();
        }

        foreach (var seed in seeds)
        {
            var result = RunFrom(graph, seed);
            foreach (var (id, gen) in result.ActivationGen)
            {
                if (!genLists.ContainsKey(id)) genLists[id] = new();
                genLists[id].Add(gen);
            }
        }

        return genLists.ToDictionary(
            kv => kv.Key,
            kv => kv.Value.Average()
        );
    }

    /// <summary>
    /// Nodes never activated from any entry point = dead code candidates.
    /// When a <see cref="RoslynContext"/> is supplied, each candidate is verified
    /// against real references via <see cref="SymbolFinder.FindReferencesAsync"/>
    /// instead of relying purely on the CA reachability heuristic.
    /// </summary>
    public static async Task<List<Node>> DeadNodes(
        Graph graph, IEnumerable<string> everActive, RoslynContext? roslyn = null)
    {
        var activeSet = everActive.ToHashSet();
        var candidates = graph.AllNodes
            .Where(n => !activeSet.Contains(n.Id))
            .ToList();

        if (roslyn == null)
        {
            // Today's exact existing behaviour — no async work needed on this path.
            return candidates;
        }

        var dead = new List<Node>();
        foreach (var node in candidates)
        {
            var symbol = roslyn.ResolveSymbol(node.Id);
            if (symbol == null)
            {
                // Can't verify either way — safer to still report it than to
                // silently drop it, matching the old (never-checked) behaviour.
                dead.Add(node);
                continue;
            }

            var references = await SymbolFinder.FindReferencesAsync(symbol, roslyn.Solution);
            var hasAnyReference = references.Any(r => r.Locations.Any());
            if (!hasAnyReference)
                dead.Add(node);
        }

        return dead;
    }

    /// <summary>
    /// Union of everything reachable from all AppService + ApiEndpoint seeds.
    /// </summary>
    public static HashSet<string> AllReachable(Graph graph)
    {
        var reached = new HashSet<string>();
        var seeds   = graph.AllNodes
            .Where(n => n.Type is NodeType.ApiEndpoint
                              or NodeType.AppServiceMethod)
            .Select(n => n.Id);

        foreach (var seed in seeds)
        {
            var result = RunFrom(graph, seed);
            foreach (var id in result.ActivationGen.Keys)
                reached.Add(id);
        }

        return reached;
    }
}
