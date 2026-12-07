<#
.SYNOPSIS
  Registers the "New Tab Feed" scheduled task for the current user.

.DESCRIPTION
  Runs the feed engine every hour, and when you sign in. If the computer was
  off or asleep at run time, the task runs as soon as it can (StartWhenAvailable),
  and only when there is a network. Each source keeps its own schedule (hourly,
  daily or weekly), so most runs only check a few sources.

  It runs as you, not as a system service, because the Claude CLI and git use
  your own sign-ins. Nothing runs while you're signed out.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File windows\install-task.ps1
#>
$ErrorActionPreference = "Stop"
$taskName = "New Tab Feed"
$launcher = Join-Path $PSScriptRoot "run-hidden.vbs"

foreach ($tool in @("node", "git", "claude")) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    Write-Warning "$tool was not found on PATH. Install it before the first run."
  }
}

$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$launcher`""
$hourly = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) `
  -RepetitionInterval (New-TimeSpan -Hours 1)
$logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$logon.Delay = "PT3M"
$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -RunOnlyIfNetworkAvailable `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Hours 1)
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action `
  -Trigger @($hourly, $logon) -Settings $settings -Principal $principal `
  -Description "Fetches, summarises and publishes the New Tab news feed." -Force | Out-Null

$engineHome = Join-Path $env:LOCALAPPDATA "NewTabFeed"
Write-Host "Registered '$taskName': hourly and at sign-in."
Write-Host "Settings and log: $engineHome"
Write-Host "Run it now:   Start-ScheduledTask -TaskName '$taskName'"
Write-Host "Remove it:    windows\uninstall-task.ps1"
