# =============================================================================
# Script module "COMSRV Tools" - shared by every COMSRV step and runbook.
# One copy of the logic for all variants (LIS, EGM, ...) and all clones.
#
# On a real Windows Tentacle the Windows code paths run. In this demo the
# steps run on a Cloud Region target (Octopus dynamic worker), so the same
# functions print what they would do instead ("SIMULATED").
# =============================================================================

function P([string]$Name, [string]$Default = "") {
    # Read an Octopus variable inside a script module
    $v = $OctopusParameters[$Name]
    if ([string]::IsNullOrEmpty($v)) { return $Default } else { return $v }
}

function Test-IsRealComsrvHost {
    return ($IsWindows -or $env:OS -eq 'Windows_NT') -and ((P "ComSrv.Simulate" "True") -ne "True")
}

function Get-ComsrvPaths {
    # Install folder = Tentacle application directory + per-tenant/per-clone folder
    $appDir = (P "ComSrv.ApplicationDirectory" "C:\Octopus\Applications")
    $folder = (P "ComSrv.InstallFolder" "Comsrv")
    # Plain string join: works on the Windows target and on the Linux demo worker
    $path   = $appDir.TrimEnd('\', '/') + '\' + $folder.Trim('\', '/')
    [pscustomobject]@{
        InstallPath = $path
        ExePath     = $path + '\Comsrv.exe'
        TaskName    = "COMSRV - $(P 'Octopus.Deployment.Tenant.Name' 'untenanted') - $(P 'Octopus.Environment.Name' '')"
    }
}

# Find THIS instance only: several COMSRVs (standard + clones) run on the same
# server with the same exe name, so we match on the full executable path.
function Get-ComsrvProcess([string]$ExePath) {
    if (Test-IsRealComsrvHost) {
        return Get-CimInstance Win32_Process -Filter "Name = 'Comsrv.exe'" |
            Where-Object { $_.ExecutablePath -eq $ExePath }
    }
    Write-Host "  [SIMULATED] Get-CimInstance Win32_Process | Where ExecutablePath -eq '$ExePath'"
    return $null
}

function Stop-ComsrvInstance([string]$ExePath, [int]$TimeoutSeconds = 60) {
    Write-Host "Stopping COMSRV at $ExePath"
    if (Test-IsRealComsrvHost) {
        $procs = Get-ComsrvProcess $ExePath
        if (-not $procs) { Write-Host "  Not running, nothing to stop"; return }
        $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
        $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
        while ((Get-ComsrvProcess $ExePath) -and (Get-Date) -lt $deadline) { Start-Sleep 2 }
        if (Get-ComsrvProcess $ExePath) { throw "COMSRV at $ExePath did not stop within $TimeoutSeconds s" }
        Write-Host "  Stopped and verified terminated"
        return
    }
    Write-Host "  [SIMULATED] Stop-Process (matched by ExecutablePath) + verify termination"
}

# COMSRV is a GUI application. A Tentacle runs as a Windows service in session 0,
# which cannot show a desktop. We register a scheduled task that runs in the
# interactive session of the COMSRV user (LogonType Interactive) and start it.
# Prerequisite: that user is logged on (e.g. auto-logon on the server).
function Start-ComsrvInteractive([string]$ExePath, [string]$TaskName, [string]$User) {
    Write-Host "Starting COMSRV in the interactive session of $User"
    $workDir = $ExePath.Substring(0, $ExePath.LastIndexOf('\'))
    if (Test-IsRealComsrvHost) {
        $action    = New-ScheduledTaskAction -Execute $ExePath -WorkingDirectory $workDir
        $principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Limited
        $settings  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
        Register-ScheduledTask -TaskName $TaskName -Action $action -Principal $principal -Settings $settings -Force | Out-Null
        Start-ScheduledTask -TaskName $TaskName
        return
    }
    Write-Host "  [SIMULATED] Register-ScheduledTask '$TaskName' -LogonType Interactive -UserId $User"
    Write-Host "  [SIMULATED] Start-ScheduledTask '$TaskName'  (working dir $workDir)"
}

function Test-ComsrvHealth([string]$ExePath, [int]$WaitSeconds = 30) {
    Write-Host "Health check: is the COMSRV at $ExePath running?"
    if ((P "Demo.FailHealthCheck" "False") -eq "True") {
        Write-Warning "Demo switch 'Fail the health check' is ticked"
        throw "COMSRV at $ExePath is NOT running (no process with that executable path)"
    }
    if (Test-IsRealComsrvHost) {
        $deadline = (Get-Date).AddSeconds($WaitSeconds)
        do { $p = Get-ComsrvProcess $ExePath; if ($p) { break }; Start-Sleep 3 } while ((Get-Date) -lt $deadline)
        if (-not $p) { throw "COMSRV at $ExePath is NOT running" }
        Write-Highlight "COMSRV healthy: PID $($p.ProcessId), started $($p.CreationDate)"
        return
    }
    $fakePid = Get-Random -Minimum 2000 -Maximum 9000
    Write-Host "  [SIMULATED] found Comsrv.exe PID $fakePid with ExecutablePath $ExePath"
    Write-Highlight "COMSRV healthy on $(P 'Octopus.Machine.Name' ''): $(P 'Octopus.Deployment.Tenant.Name' '') ($(P 'ComSrv.InstallFolder' ''))"
}
