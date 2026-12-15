<#
Shows a Windows notification (toast, with a balloon-tip fallback) when a dictionary script has finished.
Usage: powershell -File notify.ps1 -Title "..." -Message "..." [-Failed]
Only plain text is shown; nothing here runs anything.
#>
param(
    [Parameter(Mandatory = $true)][string]$Title,
    [Parameter(Mandatory = $true)][string]$Message,
    [switch]$Failed
)

$ErrorActionPreference = "Stop"
$AppId = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe"
$BalloonMillis = 8000

function Show-Toast {
    param([string]$ToastTitle, [string]$ToastMessage)
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
    $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
    $safeTitle = [System.Security.SecurityElement]::Escape($ToastTitle)
    $safeMessage = [System.Security.SecurityElement]::Escape($ToastMessage)
    $xml.LoadXml("<toast><visual><binding template='ToastGeneric'><text>$safeTitle</text><text>$safeMessage</text></binding></visual></toast>")
    $toast = New-Object Windows.UI.Notifications.ToastNotification $xml
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($AppId).Show($toast)
}

function Show-Balloon {
    param([string]$BalloonTitle, [string]$BalloonMessage, [bool]$IsError)
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $icon = New-Object System.Windows.Forms.NotifyIcon
    $icon.Icon = [System.Drawing.SystemIcons]::Information
    $icon.Visible = $true
    $kind = if ($IsError) { "Error" } else { "Info" }
    $icon.ShowBalloonTip($BalloonMillis, $BalloonTitle, $BalloonMessage, $kind)
    Start-Sleep -Milliseconds ($BalloonMillis + 500)
    $icon.Dispose()
}

try {
    Show-Toast -ToastTitle $Title -ToastMessage $Message
} catch {
    Show-Balloon -BalloonTitle $Title -BalloonMessage $Message -IsError $Failed.IsPresent
}
