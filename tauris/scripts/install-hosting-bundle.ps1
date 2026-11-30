# Runbook: install the ASP.NET Core Runtime Windows Hosting Bundle machine-wide.
# Runs on every target with the selected target tag, in the chosen environment.
$version = $OctopusParameters["HostingBundle.Version"]      # prompted, e.g. 8.0.11
$restartIis = $OctopusParameters["HostingBundle.RestartIIS"] -eq "True"
$url = "https://builds.dotnet.microsoft.com/dotnet/aspnetcore/Runtime/$version/dotnet-hosting-$version-win.exe"

Write-Highlight "Installing ASP.NET Core Hosting Bundle $version on $($OctopusParameters['Octopus.Machine.Name'])"
$real = ($IsWindows -or $env:OS -eq 'Windows_NT') -and $OctopusParameters["ComSrv.Simulate"] -ne "True"

# Idempotent: skip if this exact runtime is already present
if ($real) {
    $installed = & dotnet --list-runtimes 2>$null | Select-String "Microsoft.AspNetCore.App $version"
    if ($installed) { Write-Host "Already installed: $installed"; return }
    $exe = Join-Path $env:TEMP "dotnet-hosting-$version-win.exe"
    Invoke-WebRequest -Uri $url -OutFile $exe -UseBasicParsing
    $p = Start-Process -FilePath $exe -ArgumentList "/install /quiet /norestart" -Wait -PassThru
    if ($p.ExitCode -notin 0, 3010) { throw "Installer exit code $($p.ExitCode)" }
    if ($restartIis) { & iisreset /restart }
} else {
    Write-Host "[SIMULATED] dotnet --list-runtimes | Select-String 'Microsoft.AspNetCore.App $version' -> not found"
    Write-Host "[SIMULATED] Invoke-WebRequest $url"
    Write-Host "[SIMULATED] dotnet-hosting-$version-win.exe /install /quiet /norestart -> exit 0"
    if ($restartIis) { Write-Host "[SIMULATED] iisreset /restart" }
}
Write-Highlight "Hosting Bundle $version installed on $($OctopusParameters['Octopus.Machine.Name'])"
