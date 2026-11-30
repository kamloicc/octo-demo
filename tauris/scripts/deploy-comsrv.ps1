# Deploy one COMSRV instance (same script for LIS, EGM and every clone).
# The package is referenced as "ComSrv" and extracted by Octopus; Comsrv.ini
# has already been rendered with this tenant / environment / clone's values
# (Substitute Variables in Templates).
$pkgDir  = $OctopusParameters["Octopus.Action.Package[ComSrv].ExtractedPath"]
$pkgId   = $OctopusParameters["Octopus.Action.Package[ComSrv].PackageId"]
$pkgVer  = $OctopusParameters["Octopus.Action.Package[ComSrv].PackageVersion"]
$paths   = Get-ComsrvPaths
$user    = P "ComSrv.InteractiveUser" "TAURIS\svc-comsrv"

Write-Highlight "Deploying $pkgId $pkgVer to $($paths.InstallPath) on $(P 'Octopus.Machine.Name') for tenant $(P 'Octopus.Deployment.Tenant.Name')"

# 1. Stop only this instance (match by executable path, clones share the exe name)
Stop-ComsrvInstance -ExePath $paths.ExePath

# 2. Replace the application files (replaces the old DB upload + update.bat flow)
Write-Host "Copying package contents to $($paths.InstallPath)"
if (Test-IsRealComsrvHost) {
    New-Item -ItemType Directory -Force -Path $paths.InstallPath | Out-Null
    Copy-Item -Path (Join-Path $pkgDir '*') -Destination $paths.InstallPath -Recurse -Force
    & (Join-Path $paths.InstallPath 'update.bat')
    if ($LASTEXITCODE -ne 0) { throw "update.bat failed with exit code $LASTEXITCODE" }
} else {
    Get-ChildItem $pkgDir | ForEach-Object { Write-Host "  [SIMULATED] copy $($_.Name) -> $($paths.InstallPath)" }
    Write-Host "  [SIMULATED] update.bat -> exit 0"
}

# 3. Evidence for the audit trail (ISO 27001): the exact config this release wrote
$ini = Join-Path $pkgDir 'Comsrv.ini'
Write-Host "---- Rendered Comsrv.ini ----"
Get-Content $ini | ForEach-Object { Write-Host "  $_" }
$artifactName = ("Comsrv-$(P 'Octopus.Deployment.Tenant.Name')-$(P 'Octopus.Environment.Name')-$pkgVer.ini") -replace '[/ ]', ''
New-OctopusArtifact -Path $ini -Name $artifactName

# 4. Start it again in the interactive user session (GUI application)
Start-ComsrvInteractive -ExePath $paths.ExePath -TaskName $paths.TaskName -User $user
