# Step template "COMSRV - Confirm instance running"
# Based on Tauris' "Process - Confirm running", but it checks THIS instance by
# its executable path, so the standard EGM instance and the In-Cargo clone on
# the same server are told apart.
$installPath = $OctopusParameters['ComsrvCheck.InstallPath'].TrimEnd('\')
$exePath     = "$installPath\Comsrv.exe"
$wait        = [int]$OctopusParameters['ComsrvCheck.WaitSeconds']
$simulate    = $OctopusParameters['ComsrvCheck.Simulate'] -eq 'True'
$machine     = $OctopusParameters['Octopus.Machine.Name']
$tenant      = $OctopusParameters['Octopus.Deployment.Tenant.Name']

Write-Host "Health check: is the COMSRV at $exePath running?"
if ($OctopusParameters['ComsrvCheck.SimulateFailure'] -eq 'True') {
    Write-Warning "Demo switch 'Fail the health check' is ticked"
    throw "COMSRV at $exePath is NOT running (no process with that executable path)"
}
if ($simulate) {
    $fakePid = Get-Random -Minimum 2000 -Maximum 9000
    Write-Host "  [SIMULATED] found Comsrv.exe PID $fakePid with ExecutablePath $exePath"
    Write-Highlight "COMSRV healthy on ${machine}: $tenant ($installPath)"
    return
}
$sw = [Diagnostics.Stopwatch]::StartNew()
do {
    $p = Get-CimInstance Win32_Process -Filter "Name = 'Comsrv.exe'" | Where-Object { $_.ExecutablePath -eq $exePath }
    if ($p) { Write-Highlight "COMSRV healthy on ${machine}: PID $($p.ProcessId), started $($p.CreationDate)"; return }
    Start-Sleep -Seconds 3
} while ($sw.Elapsed.TotalSeconds -lt $wait)
throw "COMSRV at $exePath is NOT running after $wait seconds"
