# Machine policy health check for COMSRV servers (runs on each Tentacle on the
# policy's schedule, alongside the standard Tentacle health check).
# Every COMSRV instance Octopus deployed registered a scheduled task named
# "COMSRV - <tenant> - <environment>". Each one must have a running Comsrv.exe.
$tasks = Get-ScheduledTask -TaskName "COMSRV - *" -ErrorAction SilentlyContinue
if (-not $tasks) { Write-Output "No COMSRV instances registered on this machine"; return }

$down = @()
foreach ($t in $tasks) {
    $exe = $t.Actions[0].Execute
    $running = Get-CimInstance Win32_Process -Filter "Name = 'Comsrv.exe'" |
        Where-Object { $_.ExecutablePath -eq $exe }
    if ($running) { Write-Output "OK    $($t.TaskName) (PID $($running.ProcessId))" }
    else          { Write-Output "DOWN  $($t.TaskName) ($exe)"; $down += $t.TaskName }
}
if ($down.Count -gt 0) {
    # Marks the target "Unhealthy"; use Write-Warning instead for "Healthy with warnings"
    Fail-HealthCheck "COMSRV instances not running: $($down -join ', ')"
}
