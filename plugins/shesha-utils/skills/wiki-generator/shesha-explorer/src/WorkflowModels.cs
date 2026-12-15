namespace SheshaExplorer;

/// <summary>Where the steps of a workflow definition came from.</summary>
public static class WorkflowStepSource
{
    /// <summary>Only the status enum in code was read; the real BPMN steps were not loaded.</summary>
    public const string CodeStatusChain = "code-status-chain";
}

/// <summary>One named value of a status enum, in value order.</summary>
public record StatusValue(string Name, long Value);

/// <summary>A service task class tied to a workflow instance entity.</summary>
public class ServiceTaskInfo
{
    public string ClassName { get; set; } = "";
    public string? DisplayName { get; set; }
    public string InstanceEntity { get; set; } = "";
    public string ArgumentsType { get; set; } = "";
    public string? ArgumentsId { get; set; }
    public string? StatusEnum { get; set; }
}

/// <summary>A class that derives from WorkflowDefinition, with what can be read from source.</summary>
public class WorkflowDefinitionInfo
{
    public string ClassName { get; set; } = "";
    public string? DisplayName { get; set; }
    public string? Discriminator { get; set; }
    public string? InstanceEntity { get; set; }
    public string Project { get; set; } = "";
    public List<ServiceTaskInfo> ServiceTasks { get; set; } = new();
    public string? StatusEnum { get; set; }
    public List<StatusValue> Statuses { get; set; } = new();
    public string StepSource { get; set; } = WorkflowStepSource.CodeStatusChain;
}

/// <summary>The workflows block written to graph.json.</summary>
public class WorkflowReport
{
    public List<WorkflowDefinitionInfo> Definitions { get; set; } = new();
    public List<string> Notes { get; set; } = new();
}
