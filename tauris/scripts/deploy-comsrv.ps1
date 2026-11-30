# Deploy the COMSRV files (same script for LIS, EGM and every clone).
# The previous step stopped this instance; the next one starts it again.
# The package is referenced as "ComSrv" and extracted by Octopus; Comsrv.ini
# has already been rendered with this tenant / environment / clone's values
# (Substitute Variables in Templates).
$pkgDir = $OctopusParameters["Octopus.Action.Package[ComSrv].ExtractedPath"]
$pkgId  = $OctopusParameters["Octopus.Action.Package[ComSrv].PackageId"]
$pkgVer = $OctopusParameters["Octopus.Action.Package[ComSrv].PackageVersion"]
$paths  = Get-ComsrvPaths

Write-Highlight "Deploying $pkgId $pkgVer to $($paths.InstallPath) on $(P 'Octopus.Machine.Name') for tenant $(P 'Octopus.Deployment.Tenant.Name')"

# Replace the application files and run update.bat (replaces the old DB upload flow)
if (Test-IsRealComsrvHost) {
    New-Item -ItemType Directory -Force -Path $paths.InstallPath | Out-Null
    Copy-Item -Path (Join-Path $pkgDir '*') -Destination $paths.InstallPath -Recurse -Force
    & "$($paths.InstallPath)\update.bat"
    if ($LASTEXITCODE -ne 0) { throw "update.bat failed with exit code $LASTEXITCODE" }
} else {
    Get-ChildItem $pkgDir | ForEach-Object { Write-Host "  [SIMULATED] copy $($_.Name) -> $($paths.InstallPath)" }
    Write-Host "  [SIMULATED] update.bat -> exit 0"
}

# Evidence for the audit trail (ISO 27001): the exact config this release wrote
$ini = Join-Path $pkgDir 'Comsrv.ini'
Write-Host "---- Rendered Comsrv.ini ----"
Get-Content $ini | ForEach-Object { Write-Host "  $_" }
$artifactName = ("Comsrv-$(P 'Octopus.Deployment.Tenant.Name')-$(P 'Octopus.Environment.Name')-$pkgVer.ini") -replace '[/ ]', ''
New-OctopusArtifact -Path $ini -Name $artifactName
