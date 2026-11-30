# Step template "COMSRV - Stop instance and verify termination"
# Based on Tauris' "Process - Stop and Verify Termination", but it matches the
# process by its full executable path instead of its name. Stopping by name on
# EPLUSCOM1 would also kill the In-Cargo clone (same Comsrv.exe name).
$ErrorActionPreference = "Stop"
$installPath = $OctopusParameters['ComsrvStop.InstallPath'].TrimEnd('\')
$exePath     = "$installPath\Comsrv.exe"
$timeout     = [int]$OctopusParameters['ComsrvStop.TimeoutSeconds']
$force       = $OctopusParameters['ComsrvStop.Force'] -eq 'True'
$simulate    = $OctopusParameters['ComsrvStop.Simulate'] -eq 'True'

function Get-Instance {
    if ($simulate) { return $null }
    Get-CimInstance Win32_Process -Filter "Name = 'Comsrv.exe'" | Where-Object { $_.ExecutablePath -eq $exePath }
}

Write-Host "Stopping the COMSRV instance at $exePath (other instances on this server are left running)"
if ($simulate) {
    Write-Host "  [SIMULATED] Get-CimInstance Win32_Process | Where ExecutablePath -eq '$exePath' -> PID found"
    Write-Host "  [SIMULATED] Stop-Process -Id <pid>; waiting up to $timeout s"
    Write-Host "  [SIMULATED] Instance is no longer running"
    return
}

$procs = Get-Instance
if (-not $procs) { Write-Host "Instance is not running"; return }
$procs | ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }
$sw = [Diagnostics.Stopwatch]::StartNew()
while ($sw.Elapsed.TotalSeconds -lt $timeout) {
    if (-not (Get-Instance)) { Write-Host "Instance is no longer running"; return }
    Start-Sleep -Seconds 1
}
if ($force) {
    Write-Host "Force closing the instance"
    Get-Instance | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 3
    if (-not (Get-Instance)) { Write-Host "Instance is no longer running"; return }
}
throw "COMSRV at $exePath did not stop within $timeout seconds"
