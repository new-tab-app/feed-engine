<#
.SYNOPSIS
  Removes the "New Tab Feed" scheduled task. Your settings and state in
  %LOCALAPPDATA%\NewTabFeed are kept; delete that folder to remove them too.
#>
Unregister-ScheduledTask -TaskName "New Tab Feed" -Confirm:$false -ErrorAction SilentlyContinue
Write-Host "Removed the 'New Tab Feed' scheduled task."
