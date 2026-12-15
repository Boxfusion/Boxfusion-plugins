<#
Creates a Start Menu shortcut that runs open_dictionary.ps1 (closes any open dictionary window, then opens one fresh
small Edge app window) and binds a global keyboard shortcut to it (default Ctrl+Alt+D).
Windows only honours shortcut hotkeys that start with Ctrl+Alt, so keep that prefix.
Usage: powershell -File install_hotkey.ps1 [-Hotkey "CTRL+ALT+D"]
#>
param([string]$Hotkey = "CTRL+ALT+D")

$ErrorActionPreference = "Stop"
$page = Join-Path $HOME ".claude\project-dictionary\dictionary.html"
if (-not (Test-Path $page)) { throw "Build the page first: python build_dictionary.py build" }

$launcher = Join-Path $PSScriptRoot "open_dictionary.ps1"
$minimizedWindow = 7

$lnkPath = Join-Path ([Environment]::GetFolderPath("Programs")) "Project Dictionary.lnk"
$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut($lnkPath)
# The shortcut runs the launcher, which closes any open dictionary window before opening a fresh one.
$lnk.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launcher`""
$lnk.WindowStyle = $minimizedWindow
$lnk.Hotkey = $Hotkey
$lnk.Description = "Project Dictionary"
$lnk.Save()
Write-Output "Shortcut: $lnkPath  Hotkey: $Hotkey"
