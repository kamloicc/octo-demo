# Runbook: install the PowerBuilder runtime machine-wide on the selected servers.
# The installer comes from the package referenced as "PBRuntime" (built-in feed),
# so the version installed is the package version picked when the runbook is published.
$version = $OctopusParameters["Octopus.Action.Package[PBRuntime].PackageVersion"]
$pkgDir  = $OctopusParameters["Octopus.Action.Package[PBRuntime].ExtractedPath"]
$machine = $OctopusParameters['Octopus.Machine.Name']
$real    = ($IsWindows -or $env:OS -eq 'Windows_NT') -and $OctopusParameters["ComSrv.Simulate"] -ne "True"

Write-Highlight "Installing PowerBuilder runtime $version on $machine"

# Idempotent: skip when this runtime version is already registered
$uninstallKeys = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
if ($real) {
    $installed = Get-ItemProperty $uninstallKeys -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -like '*PowerBuilder*Runtime*' -and $_.DisplayVersion -eq $version }
    if ($installed) { Write-Host "Already installed: $($installed.DisplayName) $($installed.DisplayVersion)"; return }
    $msi = Get-ChildItem $pkgDir -Filter *.msi | Select-Object -First 1
    if (-not $msi) { throw "No .msi found in the PBRuntime package" }
    $log = Join-Path $env:TEMP "pbruntime-$version.log"
    $p = Start-Process msiexec.exe -ArgumentList "/i `"$($msi.FullName)`" /qn /norestart /l*v `"$log`"" -Wait -PassThru
    if ($p.ExitCode -notin 0, 3010) { throw "msiexec exit code $($p.ExitCode), see $log" }
} else {
    Write-Host "[SIMULATED] registry uninstall keys: PowerBuilder Runtime $version -> not found"
    Get-ChildItem $pkgDir | ForEach-Object { Write-Host "[SIMULATED] package file: $($_.Name)" }
    Write-Host "[SIMULATED] msiexec /i PBRuntime.msi /qn /norestart -> exit 0"
}
Write-Highlight "PowerBuilder runtime $version installed on $machine"
