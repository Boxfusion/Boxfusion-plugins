namespace SheshaExplorer;

using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

/// <summary>
/// Computes McCabe cyclomatic complexity for a method body (or any syntax
/// node) by counting decision points among its descendant nodes.
/// Pure function — no side effects, no shared state.
/// </summary>
public static class CyclomaticComplexity
{
    public static int Compute(SyntaxNode body)
    {
        var complexity = 1;

        foreach (var node in body.DescendantNodes())
        {
            switch (node)
            {
                case IfStatementSyntax:
                case ForStatementSyntax:
                case ForEachStatementSyntax:
                case WhileStatementSyntax:
                case DoStatementSyntax:
                case CatchClauseSyntax:
                case ConditionalExpressionSyntax:
                // Each case label (including fall-through labels sharing a
                // single SwitchSectionSyntax) is its own decision point.
                case CaseSwitchLabelSyntax:
                case CasePatternSwitchLabelSyntax:
                    complexity++;
                    break;
                case BinaryExpressionSyntax binary
                    when binary.IsKind(SyntaxKind.LogicalAndExpression) ||
                         binary.IsKind(SyntaxKind.LogicalOrExpression):
                    complexity++;
                    break;
            }
        }

        return complexity;
    }
}
