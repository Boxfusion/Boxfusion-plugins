<#
Handler for dictrun:// links. Accepts ONLY dictrun://run/<project>/<environment>/<script>.
The names are validated, looked up in the vault index, and shown in a confirmation box before anything runs.
Nothing from the link is ever executed as a command: it only selects a script that is already registered.
#>
param([Parameter(Mandatory = $true)][string]$Url)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms

$pattern = '^dictrun://run/([A-Za-z0-9_.-]{1,64})/([A-Za-z0-9_.-]{1,64})/([A-Za-z0-9_.-]{1,64})/?$'
if ($Url -notmatch $pattern) {
    [System.Windows.Forms.MessageBox]::Show("Refused: not a valid dictrun link.", "Project Dictionary") | Out-Null
    exit 1
}
$project, $environment, $script = $Matches[1], $Matches[2], $Matches[3]

$index = Get-Content (Join-Path $HOME ".claude\script-vault\index.json") -Raw | ConvertFrom-Json
$entry = $index.projects.$project.envs.$environment.scripts | Where-Object { $_.name -eq $script }
if (-not $entry) {
    [System.Windows.Forms.MessageBox]::Show("Refused: '$project/$environment/$script' is not in the vault.", "Project Dictionary") | Out-Null
    exit 1
}

# A script the user marked autorun (a harmless refresh) runs without the box; everything else asks first.
if ($entry.autorun -ne $true) {
    $message = "Run this script?`n`n$project / $environment / $script`nRisk: $($entry.risk)`n$($entry.description)"
    $icon = if ($entry.risk -eq "read-only") { "Question" } else { "Warning" }
    $answer = [System.Windows.Forms.MessageBox]::Show($message, "Project Dictionary", "YesNo", $icon)
    if ($answer -ne "Yes") { exit 0 }
}

$vault = Join-Path $PSScriptRoot "vault.py"
# --notify keeps this hidden process alive until the script ends, then shows a Windows notification.
python $vault run $project $environment $script --notify
