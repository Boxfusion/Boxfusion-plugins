<#
Opens the project dictionary in one Edge app window.
Any dictionary window that is already open is closed first, so pressing the hotkey twice (or asking Claude to open it
again) never leaves two copies running, and the fresh window always shows the latest built page.

Only windows whose title is exactly "Project Dictionary" in an Edge/Chrome window are closed (a normal Edge tab shows
"... - Microsoft Edge", so it never matches). Nothing is force-killed: the window is asked to close, like clicking X.

Usage:
  powershell -File open_dictionary.ps1                       close any open copy, then open a fresh one
  powershell -File open_dictionary.ps1 -Hash "project=my-project&tab=Wiki"   open at a specific view
  powershell -File open_dictionary.ps1 -CloseOnly            just close any open copy
  powershell -File open_dictionary.ps1 -Count                print how many dictionary windows are open
  powershell -File open_dictionary.ps1 -NoBuild              skip the quick page rebuild (vault and navigation re-read) before opening
#>
param([string]$Hash = "", [switch]$CloseOnly, [switch]$Count, [switch]$NoBuild)

$ErrorActionPreference = "Stop"
$WindowTitle = "Project Dictionary"
$WindowClass = "Chrome_WidgetWin_1"
$CloseWaitMs = 4000
$PollMs = 150

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class DictionaryWindows
{
    private delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);

    private const uint WM_CLOSE = 0x0010;

    public static List<IntPtr> Find(string title, string windowClass)
    {
        var found = new List<IntPtr>();
        EnumWindows((hwnd, _) =>
        {
            if (!IsWindowVisible(hwnd)) return true;
            var name = new StringBuilder(256);
            var cls = new StringBuilder(256);
            GetWindowText(hwnd, name, name.Capacity);
            GetClassName(hwnd, cls, cls.Capacity);
            if (name.ToString() == title && cls.ToString() == windowClass) found.Add(hwnd);
            return true;
        }, IntPtr.Zero);
        return found;
    }

    public static void Close(IntPtr hwnd) { PostMessage(hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero); }

    public static bool Exists(IntPtr hwnd) { return IsWindow(hwnd); }
}
'@

function Close-OpenDictionaries {
    <# Ask every open dictionary window to close and wait briefly; returns how many were open. #>
    $open = [DictionaryWindows]::Find($WindowTitle, $WindowClass)
    foreach ($handle in $open) { [DictionaryWindows]::Close($handle) }
    $waited = 0
    while ($waited -lt $CloseWaitMs -and ($open | Where-Object { [DictionaryWindows]::Exists($_) })) {
        Start-Sleep -Milliseconds $PollMs
        $waited += $PollMs
    }
    $stuck = @($open | Where-Object { [DictionaryWindows]::Exists($_) }).Count
    if ($stuck -gt 0) { Write-Warning "$stuck dictionary window(s) did not close in time." }
    return $open.Count
}

function Get-EdgePath {
    <# Locate msedge.exe in the usual install folders. #>
    $candidates = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")
    $found = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $found) { throw "Microsoft Edge was not found." }
    return $found
}

if ($Count) { Write-Output ([DictionaryWindows]::Find($WindowTitle, $WindowClass)).Count; return }

$closed = Close-OpenDictionaries
if ($CloseOnly) { Write-Output "closed $closed dictionary window(s)"; return }

function Find-SkillScript {
    <# Locate scripts\<file> of a skill: the personal skills folder first, then the newest plugin install. #>
    param([string]$Skill, [string]$File)
    $personal = Join-Path $HOME ".claude\skills\$Skill\scripts\$File"
    if (Test-Path $personal) { return $personal }
    $installed = Get-ChildItem (Join-Path $HOME ".claude\plugins\cache\*\*\*\skills\$Skill\scripts\$File") -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($installed) { return $installed.FullName }
    return $null
}

function Update-DictionaryPage {
    <# Re-read the script vault and rebuild the page, so scripts, environments and navigation rules added since the last
       open are shown. Entities are not re-extracted here (that is the Refresh data button). A failure only warns. #>
    $python = (Get-Command python -ErrorAction SilentlyContinue).Source
    if (-not $python) { Write-Warning "python was not found; opening the page as it was last built."; return }
    $vault = Find-SkillScript "script-vault" "vault.py"
    $build = Join-Path $PSScriptRoot "build_dictionary.py"
    if ($vault) { & $python $vault export-index | Out-Null }
    & $python $build build | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Warning "The page rebuild failed; opening the page as it was last built." }
}

if (-not $NoBuild) { Update-DictionaryPage }
$page = Join-Path $HOME ".claude\project-dictionary\dictionary.html"
if (-not (Test-Path $page)) { throw "Build the page first: python build_dictionary.py build" }
$uri = ([System.Uri]$page).AbsoluteUri
if ($Hash) { $uri = "$uri#$($Hash.TrimStart('#'))" }
Start-Process (Get-EdgePath) -ArgumentList "--app=$uri", "--window-size=1100,720"
Write-Output "closed $closed, opened 1"
