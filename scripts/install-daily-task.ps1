param(
    [ValidatePattern('^([01][0-9]|2[0-3]):[0-5][0-9]$')]
    [string] $At = '08:00'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $root 'src\run.js'
$node = (Get-Command node.exe -CommandType Application).Source
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
& $node $entry
if ($LASTEXITCODE -ne 0) {
    throw 'The live review failed. Resolve the report errors before installing the daily task.'
}

$action = New-ScheduledTaskAction -Execute $node -Argument "`"$entry`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Daily -At ([datetime]::Today.Add([timespan]::Parse($At)))
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'Core Identity Access Review' -Action $action -Trigger $trigger `
    -Principal $principal -Settings $settings -Force
