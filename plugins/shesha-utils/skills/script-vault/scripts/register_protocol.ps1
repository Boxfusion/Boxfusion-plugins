<#
Registers (or removes with -Remove) the dictrun:// link handler for the CURRENT USER only (HKCU, no admin rights).
Usage: powershell -File register_protocol.ps1 [-Remove]
#>
param([switch]$Remove)

$key = "HKCU:\Software\Classes\dictrun"
if ($Remove) {
    if (Test-Path $key) { Remove-Item $key -Recurse -Force }
    Write-Output "dictrun:// handler removed"
    exit 0
}

$handler = Join-Path $PSScriptRoot "dictrun_handler.ps1"
New-Item -Path "$key\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path $key -Name "(Default)" -Value "URL:Project Dictionary Run"
Set-ItemProperty -Path $key -Name "URL Protocol" -Value ""
$command = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$handler`" `"%1`""
Set-ItemProperty -Path "$key\shell\open\command" -Name "(Default)" -Value $command
Write-Output "dictrun:// handler registered -> $handler"
