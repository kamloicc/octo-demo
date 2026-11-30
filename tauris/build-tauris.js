// =============================================================================
// Tauris BV pilot - builds a "Tauris Pilot" space on an Octopus instance.
//
// Run it in the browser console of a signed-in Octopus tab (uses your session),
// or with Node 18+:  OCTOPUS_URL=... OCTOPUS_API_KEY=... node build-tauris.js
// It is re-runnable: existing objects are found by name and updated.
//
// Model (from Tauris' pilot input, 17 Nov):
//   1 tenanted project "PowerBuilder COMSRV" replaces the per-variant projects
//   (COMSRV - LIS, COMSRV - EGM, ... 10 in the inventory) and their clones.
//   - one channel per variant -> each variant keeps its own package, version
//     numbers and release cycle (LIS 1.8x, EGM 2.8x)
//   - tenants = customers; a clone is its own tenant (tenants are not billed)
//   - Comsrv.ini rendered per tenant / environment / clone
//   - runbooks for restart + health, a server-maintenance project for the
//     Hosting Bundle, and a machine policy health check
// =============================================================================
const SCRIPTS = {
 "comsrv-tools.psm1": "# =============================================================================\n# Script module \"COMSRV Tools\" - shared by every COMSRV step and runbook.\n# One copy of the logic for all variants (LIS, EGM, ...) and all clones.\n#\n# On a real Windows Tentacle the Windows code paths run. In this demo the\n# steps run on a Cloud Region target (Octopus dynamic worker), so the same\n# functions print what they would do instead (\"SIMULATED\").\n# =============================================================================\n\nfunction P([string]$Name, [string]$Default = \"\") {\n    # Read an Octopus variable inside a script module\n    $v = $OctopusParameters[$Name]\n    if ([string]::IsNullOrEmpty($v)) { return $Default } else { return $v }\n}\n\nfunction Test-IsRealComsrvHost {\n    return ($IsWindows -or $env:OS -eq 'Windows_NT') -and ((P \"ComSrv.Simulate\" \"True\") -ne \"True\")\n}\n\nfunction Get-ComsrvPaths {\n    # Install folder = Tentacle application directory + per-tenant/per-clone folder\n    $appDir = (P \"ComSrv.ApplicationDirectory\" \"C:\\Octopus\\Applications\")\n    $folder = (P \"ComSrv.InstallFolder\" \"Comsrv\")\n    # Plain string join: works on the Windows target and on the Linux demo worker\n    $path   = $appDir.TrimEnd('\\', '/') + '\\' + $folder.Trim('\\', '/')\n    [pscustomobject]@{\n        InstallPath = $path\n        ExePath     = $path + '\\Comsrv.exe'\n        TaskName    = \"COMSRV - $(P 'Octopus.Deployment.Tenant.Name' 'untenanted') - $(P 'Octopus.Environment.Name' '')\"\n    }\n}\n\n# Find THIS instance only: several COMSRVs (standard + clones) run on the same\n# server with the same exe name, so we match on the full executable path.\nfunction Get-ComsrvProcess([string]$ExePath) {\n    if (Test-IsRealComsrvHost) {\n        return Get-CimInstance Win32_Process -Filter \"Name = 'Comsrv.exe'\" |\n            Where-Object { $_.ExecutablePath -eq $ExePath }\n    }\n    Write-Host \"  [SIMULATED] Get-CimInstance Win32_Process | Where ExecutablePath -eq '$ExePath'\"\n    return $null\n}\n\nfunction Stop-ComsrvInstance([string]$ExePath, [int]$TimeoutSeconds = 60) {\n    Write-Host \"Stopping COMSRV at $ExePath\"\n    if (Test-IsRealComsrvHost) {\n        $procs = Get-ComsrvProcess $ExePath\n        if (-not $procs) { Write-Host \"  Not running, nothing to stop\"; return }\n        $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }\n        $deadline = (Get-Date).AddSeconds($TimeoutSeconds)\n        while ((Get-ComsrvProcess $ExePath) -and (Get-Date) -lt $deadline) { Start-Sleep 2 }\n        if (Get-ComsrvProcess $ExePath) { throw \"COMSRV at $ExePath did not stop within $TimeoutSeconds s\" }\n        Write-Host \"  Stopped and verified terminated\"\n        return\n    }\n    Write-Host \"  [SIMULATED] Stop-Process (matched by ExecutablePath) + verify termination\"\n}\n\n# COMSRV is a GUI application. A Tentacle runs as a Windows service in session 0,\n# which cannot show a desktop. We register a scheduled task that runs in the\n# interactive session of the COMSRV user (LogonType Interactive) and start it.\n# Prerequisite: that user is logged on (e.g. auto-logon on the server).\nfunction Start-ComsrvInteractive([string]$ExePath, [string]$TaskName, [string]$User) {\n    Write-Host \"Starting COMSRV in the interactive session of $User\"\n    $workDir = $ExePath.Substring(0, $ExePath.LastIndexOf('\\'))\n    if (Test-IsRealComsrvHost) {\n        $action    = New-ScheduledTaskAction -Execute $ExePath -WorkingDirectory $workDir\n        $principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Limited\n        $settings  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)\n        Register-ScheduledTask -TaskName $TaskName -Action $action -Principal $principal -Settings $settings -Force | Out-Null\n        Start-ScheduledTask -TaskName $TaskName\n        return\n    }\n    Write-Host \"  [SIMULATED] Register-ScheduledTask '$TaskName' -LogonType Interactive -UserId $User\"\n    Write-Host \"  [SIMULATED] Start-ScheduledTask '$TaskName'  (working dir $workDir)\"\n}\n\nfunction Test-ComsrvHealth([string]$ExePath, [int]$WaitSeconds = 30) {\n    Write-Host \"Health check: is the COMSRV at $ExePath running?\"\n    if ((P \"Demo.FailHealthCheck\" \"False\") -eq \"True\") {\n        Write-Warning \"Demo switch 'Fail the health check' is ticked\"\n        throw \"COMSRV at $ExePath is NOT running (no process with that executable path)\"\n    }\n    if (Test-IsRealComsrvHost) {\n        $deadline = (Get-Date).AddSeconds($WaitSeconds)\n        do { $p = Get-ComsrvProcess $ExePath; if ($p) { break }; Start-Sleep 3 } while ((Get-Date) -lt $deadline)\n        if (-not $p) { throw \"COMSRV at $ExePath is NOT running\" }\n        Write-Highlight \"COMSRV healthy: PID $($p.ProcessId), started $($p.CreationDate)\"\n        return\n    }\n    $fakePid = Get-Random -Minimum 2000 -Maximum 9000\n    Write-Host \"  [SIMULATED] found Comsrv.exe PID $fakePid with ExecutablePath $ExePath\"\n    Write-Highlight \"COMSRV healthy on $(P 'Octopus.Machine.Name' ''): $(P 'Octopus.Deployment.Tenant.Name' '') ($(P 'ComSrv.InstallFolder' ''))\"\n}\n",
 "deploy-comsrv.ps1": "# Deploy one COMSRV instance (same script for LIS, EGM and every clone).\n# The package is referenced as \"ComSrv\" and extracted by Octopus; Comsrv.ini\n# has already been rendered with this tenant / environment / clone's values\n# (Substitute Variables in Templates).\n$pkgDir  = $OctopusParameters[\"Octopus.Action.Package[ComSrv].ExtractedPath\"]\n$pkgId   = $OctopusParameters[\"Octopus.Action.Package[ComSrv].PackageId\"]\n$pkgVer  = $OctopusParameters[\"Octopus.Action.Package[ComSrv].PackageVersion\"]\n$paths   = Get-ComsrvPaths\n$user    = P \"ComSrv.InteractiveUser\" \"TAURIS\\svc-comsrv\"\n\nWrite-Highlight \"Deploying $pkgId $pkgVer to $($paths.InstallPath) on $(P 'Octopus.Machine.Name') for tenant $(P 'Octopus.Deployment.Tenant.Name')\"\n\n# 1. Stop only this instance (match by executable path, clones share the exe name)\nStop-ComsrvInstance -ExePath $paths.ExePath\n\n# 2. Replace the application files (replaces the old DB upload + update.bat flow)\nWrite-Host \"Copying package contents to $($paths.InstallPath)\"\nif (Test-IsRealComsrvHost) {\n    New-Item -ItemType Directory -Force -Path $paths.InstallPath | Out-Null\n    Copy-Item -Path (Join-Path $pkgDir '*') -Destination $paths.InstallPath -Recurse -Force\n    & (Join-Path $paths.InstallPath 'update.bat')\n    if ($LASTEXITCODE -ne 0) { throw \"update.bat failed with exit code $LASTEXITCODE\" }\n} else {\n    Get-ChildItem $pkgDir | ForEach-Object { Write-Host \"  [SIMULATED] copy $($_.Name) -> $($paths.InstallPath)\" }\n    Write-Host \"  [SIMULATED] update.bat -> exit 0\"\n}\n\n# 3. Evidence for the audit trail (ISO 27001): the exact config this release wrote\n$ini = Join-Path $pkgDir 'Comsrv.ini'\nWrite-Host \"---- Rendered Comsrv.ini ----\"\nGet-Content $ini | ForEach-Object { Write-Host \"  $_\" }\n$artifactName = (\"Comsrv-$(P 'Octopus.Deployment.Tenant.Name')-$(P 'Octopus.Environment.Name')-$pkgVer.ini\") -replace '[/ ]', ''\nNew-OctopusArtifact -Path $ini -Name $artifactName\n\n# 4. Start it again in the interactive user session (GUI application)\nStart-ComsrvInteractive -ExePath $paths.ExePath -TaskName $paths.TaskName -User $user\n",
 "health-comsrv.ps1": "# Verify that THIS tenant's / clone's COMSRV is running (matched by exe path).\n$paths = Get-ComsrvPaths\nTest-ComsrvHealth -ExePath $paths.ExePath\n",
 "install-hosting-bundle.ps1": "# Runbook: install the ASP.NET Core Runtime Windows Hosting Bundle machine-wide.\n# Runs on every target with the selected target tag, in the chosen environment.\n$version = $OctopusParameters[\"HostingBundle.Version\"]      # prompted, e.g. 8.0.11\n$restartIis = $OctopusParameters[\"HostingBundle.RestartIIS\"] -eq \"True\"\n$url = \"https://builds.dotnet.microsoft.com/dotnet/aspnetcore/Runtime/$version/dotnet-hosting-$version-win.exe\"\n\nWrite-Highlight \"Installing ASP.NET Core Hosting Bundle $version on $($OctopusParameters['Octopus.Machine.Name'])\"\n$real = ($IsWindows -or $env:OS -eq 'Windows_NT') -and $OctopusParameters[\"ComSrv.Simulate\"] -ne \"True\"\n\n# Idempotent: skip if this exact runtime is already present\nif ($real) {\n    $installed = & dotnet --list-runtimes 2>$null | Select-String \"Microsoft.AspNetCore.App $version\"\n    if ($installed) { Write-Host \"Already installed: $installed\"; return }\n    $exe = Join-Path $env:TEMP \"dotnet-hosting-$version-win.exe\"\n    Invoke-WebRequest -Uri $url -OutFile $exe -UseBasicParsing\n    $p = Start-Process -FilePath $exe -ArgumentList \"/install /quiet /norestart\" -Wait -PassThru\n    if ($p.ExitCode -notin 0, 3010) { throw \"Installer exit code $($p.ExitCode)\" }\n    if ($restartIis) { & iisreset /restart }\n} else {\n    Write-Host \"[SIMULATED] dotnet --list-runtimes | Select-String 'Microsoft.AspNetCore.App $version' -> not found\"\n    Write-Host \"[SIMULATED] Invoke-WebRequest $url\"\n    Write-Host \"[SIMULATED] dotnet-hosting-$version-win.exe /install /quiet /norestart -> exit 0\"\n    if ($restartIis) { Write-Host \"[SIMULATED] iisreset /restart\" }\n}\nWrite-Highlight \"Hosting Bundle $version installed on $($OctopusParameters['Octopus.Machine.Name'])\"\n",
 "machine-policy-health.ps1": "# Machine policy health check for COMSRV servers (runs on each Tentacle on the\n# policy's schedule, alongside the standard Tentacle health check).\n# Every COMSRV instance Octopus deployed registered a scheduled task named\n# \"COMSRV - <tenant> - <environment>\". Each one must have a running Comsrv.exe.\n$tasks = Get-ScheduledTask -TaskName \"COMSRV - *\" -ErrorAction SilentlyContinue\nif (-not $tasks) { Write-Output \"No COMSRV instances registered on this machine\"; return }\n\n$down = @()\nforeach ($t in $tasks) {\n    $exe = $t.Actions[0].Execute\n    $running = Get-CimInstance Win32_Process -Filter \"Name = 'Comsrv.exe'\" |\n        Where-Object { $_.ExecutablePath -eq $exe }\n    if ($running) { Write-Output \"OK    $($t.TaskName) (PID $($running.ProcessId))\" }\n    else          { Write-Output \"DOWN  $($t.TaskName) ($exe)\"; $down += $t.TaskName }\n}\nif ($down.Count -gt 0) {\n    # Marks the target \"Unhealthy\"; use Write-Warning instead for \"Healthy with warnings\"\n    Fail-HealthCheck \"COMSRV instances not running: $($down -join ', ')\"\n}\n",
 "restart-comsrv.ps1": "# Runbook: restart one COMSRV instance without the old monitoring program.\n$paths = Get-ComsrvPaths\n$user  = P \"ComSrv.InteractiveUser\" \"TAURIS\\svc-comsrv\"\nWrite-Highlight \"Restarting COMSRV for $(P 'Octopus.Deployment.Tenant.Name') on $(P 'Octopus.Machine.Name') ($($paths.InstallPath))\"\nStop-ComsrvInstance -ExePath $paths.ExePath\nStart-ComsrvInteractive -ExePath $paths.ExePath -TaskName $paths.TaskName -User $user\nTest-ComsrvHealth -ExePath $paths.ExePath\n"
};

// --- tiny store-only ZIP writer, so the demo packages are built in place ----
function crc32(buf) { let c, crc = 0xFFFFFFFF; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xFF; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xFFFFFFFF) >>> 0; }
function makeZip(files) {
  const enc = new TextEncoder(); const parts = []; const central = []; let offset = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const [name, text] of Object.entries(files)) {
    const nb = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const head = [...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nb.length), ...u16(0)];
    parts.push(new Uint8Array(head), nb, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nb.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), nb);
    offset += head.length + nb.length + data.length;
  }
  const cdSize = central.reduce((a, p) => a + p.length, 0);
  const n = Object.keys(files).length;
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(n), ...u16(n), ...u32(cdSize), ...u32(offset), ...u16(0)]);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}
const INI = [
  "; Comsrv.ini - rendered by Octopus at deploy time (Substitute Variables in Templates)",
  "[Database]", "Database=#{ComSrv.Database}", "Servername=#{ComSrv.ServerName}", "UserName=#{ComSrv.UserName}", "",
  "[Comsrv]", "SoftwareCode=#{ComSrv.SoftwareCode}", "MonitorCode=#{ComSrv.MonitorCode}", "ForcedMsqContact=#{ComSrv.ForcedMsqContact}", "ExcludeMedia=#{ComSrv.ExcludeMedia}", "ForcedMedium=#{ComSrv.ForcedMedium}", "",
  "[Octopus]", "; audit trail: which release / tenant / environment wrote this file", "Release=#{Octopus.Release.Number}", "Tenant=#{Octopus.Deployment.Tenant.Name}", "Environment=#{Octopus.Environment.Name}", "DeploymentId=#{Octopus.Deployment.Id}", ""].join("\r\n");
const PACKAGES = { "Tauris.ComSrv.LIS": ["1.84.0", "1.85.0", "1.86.0", "1.87.0"], "Tauris.ComSrv.EGM": ["2.79.0", "2.80.0", "2.81.0"] };
const SPACE_NAME = "Tauris Pilot";

const isNode = typeof window === "undefined";
const BASE = isNode ? process.env.OCTOPUS_URL.replace(/\/$/, "") : location.origin;
const log = [];
const say = (m) => { log.push(m); if (isNode) console.log(m); };
function headers(json = true) {
  const h = {};
  if (json) h["Content-Type"] = "application/json";
  if (isNode) h["X-Octopus-ApiKey"] = process.env.OCTOPUS_API_KEY;
  else h["X-Octopus-Csrf-Token"] = (document.cookie.match(/Octopus-Csrf-Token[^=]*=([^;]+)/) || [])[1] || ""; // raw cookie value, not URL-decoded
  return h;
}
async function api(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: headers(), body: body === undefined ? undefined : JSON.stringify(body), credentials: "include" });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status}: ${t.slice(0, 600)}`);
  return t ? JSON.parse(t) : null;
}
const byName = (list, name) => list.find((x) => x.Name === name);
const guid = () => (crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16); }));

async function upsert(S, coll, name, body, { update = true } = {}) {
  const all = await api("GET", `/api/${S}/${coll}/all`);
  const found = byName(all, name);
  if (!found) { say(`+ ${coll}: ${name}`); return api("POST", `/api/${S}/${coll}`, { Name: name, ...body }); }
  if (!update) return found;
  say(`~ ${coll}: ${name}`);
  return api("PUT", `/api/${S}/${coll}/${found.Id}`, { ...found, ...body, Name: name });
}

async function build() {
  // ---------------------------------------------------------------- space ---
  const me = await api("GET", "/api/users/me");
  let space = byName(await api("GET", "/api/spaces/all"), SPACE_NAME);
  if (!space) {
    say(`+ space ${SPACE_NAME}`);
    space = await api("POST", "/api/spaces", { Name: SPACE_NAME, Description: "Tauris BV pilot: PowerBuilder COMSRV (LIS + EGM + In-Cargo clone) in one tenanted project.", SpaceManagersTeamMembers: [me.Id], SpaceManagersTeams: [], IsDefault: false, TaskQueueStopped: false });
  }
  const S = space.Id;

  // -------------------------------------------------------- environments ---
  const envNames = ["Development", "Test-Acceptance", "Production"];
  const env = {};
  for (const n of envNames) env[n] = await upsert(S, "environments", n, { UseGuidedFailure: n === "Production", AllowDynamicInfrastructure: false }, { update: false });
  const E = (n) => env[n].Id;

  // --------------------------------------------------------- worker pool ---
  let pools = await api("GET", `/api/${S}/workerpools/all`);
  let wp = pools.find((p) => p.WorkerPoolType === "DynamicWorkerPool" && p.WorkerType === "UbuntuDefault");
  if (!wp) wp = await api("POST", `/api/${S}/workerpools`, { Name: "Hosted Ubuntu", WorkerPoolType: "DynamicWorkerPool", WorkerType: "UbuntuDefault", IsDefault: true });

  // ----------------------------------------------------------- lifecycle ---
  const lc = await upsert(S, "lifecycles", "Tauris (Dev > Test-Acceptance > Production)", {
    Description: "Same lifecycle for every customer. Each tenant only deploys to the environments it is connected to.",
    Phases: [
      { Name: "Development", AutomaticDeploymentTargets: [], OptionalDeploymentTargets: [E("Development")], MinimumEnvironmentsBeforePromotion: 0, IsOptionalPhase: true },
      { Name: "Test-Acceptance", AutomaticDeploymentTargets: [], OptionalDeploymentTargets: [E("Test-Acceptance")], MinimumEnvironmentsBeforePromotion: 0, IsOptionalPhase: false },
      { Name: "Production", AutomaticDeploymentTargets: [], OptionalDeploymentTargets: [E("Production")], MinimumEnvironmentsBeforePromotion: 0, IsOptionalPhase: false, IsPriorityPhase: true },
    ],
    ReleaseRetentionPolicy: { Unit: "Items", QuantityToKeep: 30, ShouldKeepForever: false },
    TentacleRetentionPolicy: { Unit: "Items", QuantityToKeep: 3, ShouldKeepForever: false },
  });

  // ------------------------------------------------------------ tag sets ---
  const customers = ["LIS", "LISA", "LSB", "MDK", "TOS", "EGM", "ENS", "SSB", "EEN", "TRS", "VLOOT"];
  const tagSets = [
    { Name: "Customer", Description: "The customer (tenant) an instance belongs to.", Tags: customers.map((c) => ({ Name: c, Color: "#1565C0" })) },
    { Name: "COMSRV Variant", Description: "Which COMSRV binaries a tenant runs. Drives channel + step scoping.", Tags: [{ Name: "LIS", Color: "#2E7D32" }, { Name: "EGM", Color: "#EF6C00" }] },
    { Name: "Instance Type", Description: "Primary installation or a clone (same binaries, different config).", Tags: [{ Name: "Primary", Color: "#37474F" }, { Name: "Clone", Color: "#6A1B9A" }] },
  ];
  for (const ts of tagSets) {
    const all = await api("GET", `/api/${S}/tagsets/all`);
    const f = byName(all, ts.Name);
    if (!f) { say(`+ tagset ${ts.Name}`); await api("POST", `/api/${S}/tagsets`, { ...ts, Scopes: ["Tenant"], Type: "MultiSelect" }); }
  }

  // ------------------------------------------------------ machine policy ---
  const mpTemplate = await api("GET", `/api/${S}/machinepolicies/template`);
  const mpAll = await api("GET", `/api/${S}/machinepolicies/all`);
  const mpName = "Tauris Windows servers (COMSRV)";
  let mp = byName(mpAll, mpName);
  const mpBody = {
    ...(mp || mpTemplate), Name: mpName, IsDefault: false,
    Description: "Hourly health check. Besides Tentacle connectivity, checks every COMSRV instance Octopus deployed on the machine is running (matched by exe path).",
    MachineHealthCheckPolicy: { ...(mp || mpTemplate).MachineHealthCheckPolicy, HealthCheckInterval: "01:00:00", PowerShellHealthCheckPolicy: { RunType: "Inline", ScriptBody: SCRIPTS["machine-policy-health.ps1"] } },
  };
  mp = mp ? await api("PUT", `/api/${S}/machinepolicies/${mp.Id}`, mpBody) : await api("POST", `/api/${S}/machinepolicies`, mpBody);
  say("~ machine policy " + mpName);

  // ------------------------------------------------------- script module ---
  const modName = "COMSRV Tools";
  let mod = byName(await api("GET", `/api/${S}/libraryvariablesets/all?contentType=ScriptModule`), modName);
  if (!mod) mod = await api("POST", `/api/${S}/libraryvariablesets`, { Name: modName, ContentType: "ScriptModule", Description: "Stop / start-in-interactive-session / health functions shared by all COMSRV steps and runbooks." });
  const modVars = await api("GET", `/api/${S}/variables/${mod.VariableSetId}`);
  modVars.Variables = [
    { Name: `Octopus.Script.Module[${modName}]`, Value: SCRIPTS["comsrv-tools.psm1"], Type: "String", Scope: {} },
    { Name: `Octopus.Script.Module.Language[${modName}]`, Value: "PowerShell", Type: "String", Scope: {} },
  ];
  await api("PUT", `/api/${S}/variables/${mod.VariableSetId}`, modVars);
  say("~ script module " + modName);

  // ------------------------------------------------------------ packages ---
  for (const [pid, versions] of Object.entries(PACKAGES)) for (const ver of versions) {
    const file = `${pid}.${ver}.zip`;
    const blob = makeZip({ "Comsrv.exe": `PowerBuilder COMSRV ${pid} ${ver} (demo placeholder binary)\r\n`, "Comsrv.ini": INI, "update.bat": "@echo off\r\nrem update.bat - validates and extracts the COMSRV package\r\nexit /b 0\r\n", "version.txt": `${pid} ${ver}\r\n`, "pbvm.dll": "PowerBuilder runtime placeholder\r\n" });
    const fd = new FormData();
    fd.append("file", blob, file);
    const r = await fetch(`${BASE}/api/${S}/packages/raw?overwriteMode=OverwriteExisting`, { method: "POST", headers: headers(false), body: fd, credentials: "include" });
    if (!r.ok) throw new Error(`upload ${file} -> ${r.status} ${(await r.text()).slice(0, 300)}`);
    say("^ package " + file);
  }

  // ------------------------------------------------------- project group ---
  const pg = await upsert(S, "projectgroups", "Communication Servers (COMSRV)", { Description: "All PowerBuilder COMSRV variants and clones." }, { update: false });
  const pgOps = await upsert(S, "projectgroups", "Platform & Operations", { Description: "Machine-wide maintenance runbooks." }, { update: false });

  // ------------------------------------------------------------- project ---
  const projName = "PowerBuilder COMSRV";
  const T = (name, label, help) => ({ Name: name, Label: label, HelpText: help, DefaultValue: "", DisplaySettings: { "Octopus.ControlType": "SingleLineText" } });
  const templates = [
    T("ComSrv.InstallFolder", "Install folder", "Relative to the Tentacle application directory, e.g. Comsrv\\Comsrv-in-cargo"),
    T("ComSrv.SoftwareCode", "SoftwareCode", "Comsrv.ini"),
    T("ComSrv.MonitorCode", "MonitorCode", "Comsrv.ini"),
    T("ComSrv.ForcedMsqContact", "ForcedMsqContact", "Comsrv.ini"),
    T("ComSrv.ExcludeMedia", "ExcludeMedia", "Comsrv.ini"),
    T("ComSrv.ForcedMedium", "ForcedMedium", "Comsrv.ini"),
  ];
  let proj = byName(await api("GET", `/api/${S}/projects/all`), projName);
  const projBody = {
    Name: projName, Slug: "powerbuilder-comsrv", ProjectGroupId: pg.Id, LifecycleId: lc.Id,
    Description: "ONE project for every PowerBuilder COMSRV variant and clone. Today: LIS + EGM (+ In-Cargo clone). Adding ENS, LISA, MDK, SSB... = a channel + a tenant, not a new project.",
    TenantedDeploymentMode: "Tenanted", IncludedLibraryVariableSetIds: [mod.Id],
    ProjectConnectivityPolicy: { AllowDeploymentsToNoTargets: false, SkipMachineBehavior: "None", ExcludeUnhealthyTargets: false, TargetRoles: [] },
  };
  if (!proj) { say("+ project " + projName); proj = await api("POST", `/api/${S}/projects`, projBody); }
  proj = await api("GET", `/api/${S}/projects/${proj.Id}`);
  const existingT = proj.Templates || [];
  proj.Templates = templates.map((t) => ({ ...t, Id: (existingT.find((x) => x.Name === t.Name) || {}).Id || guid() }));
  Object.assign(proj, { Description: projBody.Description, IncludedLibraryVariableSetIds: [mod.Id], TenantedDeploymentMode: "Tenanted", LifecycleId: lc.Id });
  proj = await api("PUT", `/api/${S}/projects/${proj.Id}`, proj);
  const P = proj.Id;
  const tplId = (n) => proj.Templates.find((t) => t.Name === n).Id;

  // ------------------------------------------------------------ channels ---
  let chans = (await api("GET", `/api/${S}/projects/${P}/channels?take=50`)).Items;
  let chLIS = byName(chans, "LIS COMSRV") || chans.find((c) => c.IsDefault);
  chLIS = await api("PUT", `/api/${S}/channels/${chLIS.Id}`, { ...chLIS, Name: "LIS COMSRV", Description: "LIS binaries (Tauris.ComSrv.LIS, 1.x). Own versions and release cycle.", TenantTags: ["COMSRV Variant/LIS"], Rules: [], IsDefault: true });
  let chEGM = byName(chans, "EGM COMSRV");
  const egmBody = { ProjectId: P, Name: "EGM COMSRV", Description: "EGM binaries (Tauris.ComSrv.EGM, 2.x), deployed to EGM and its clones.", TenantTags: ["COMSRV Variant/EGM"], Rules: [], IsDefault: false, LifecycleId: null };
  chEGM = chEGM ? await api("PUT", `/api/${S}/channels/${chEGM.Id}`, { ...chEGM, ...egmBody }) : await api("POST", `/api/${S}/channels`, egmBody);
  say("~ channels LIS COMSRV / EGM COMSRV");

  // ------------------------------------------------------------- process ---
  const target = { "Octopus.Action.TargetRoles": "comsrv-server" };
  const psInline = (body) => ({ "Octopus.Action.Script.ScriptSource": "Inline", "Octopus.Action.Script.Syntax": "PowerShell", "Octopus.Action.Script.ScriptBody": body, "Octopus.Action.RunOnServer": "false" });
  const builtIn = (await api("GET", `/api/${S}/feeds/all`)).find((f) => f.FeedType === "BuiltIn");
  const pkgRef = (pid) => [{ Name: "ComSrv", PackageId: pid, FeedId: builtIn.Id, AcquisitionLocation: "ExecutionTarget", Properties: { Extract: "True", SelectionMode: "immediate", Purpose: "" } }];
  const action = (o) => ({ IsDisabled: false, IsRequired: false, CanBeUsedForProjectVersioning: true, Condition: "Success", Environments: [], ExcludedEnvironments: [], Channels: [], TenantTags: [], Packages: [], Notes: null, WorkerPoolId: wp.Id, Container: { Image: null, FeedId: null }, ...o });
  const step = (name, act, props = target) => ({ Name: name, Condition: "Success", StartTrigger: "StartAfterPrevious", PackageRequirement: "LetOctopusDecide", Properties: props, Actions: [action({ Name: name, ...act })] });
  const deployStep = (variant, ch) => step(`Deploy ${variant} COMSRV`, {
    ActionType: "Octopus.Script", Channels: [ch.Id], TenantTags: [`COMSRV Variant/${variant}`], Packages: pkgRef(`Tauris.ComSrv.${variant}`),
    Notes: `Runs only for ${variant} tenants (channel + tenant tag). Same script for every variant and clone.`,
    Properties: { ...psInline(SCRIPTS["deploy-comsrv.ps1"]), "Octopus.Action.EnabledFeatures": "Octopus.Features.SubstituteInFiles", "Octopus.Action.SubstituteInFiles.Enabled": "True", "Octopus.Action.SubstituteInFiles.TargetFiles": "ComSrv/Comsrv.ini" },
  });
  const steps = [
    step("Approve Production deployment", {
      ActionType: "Octopus.Manual", Environments: [E("Production")], WorkerPoolId: null,
      Notes: "ISO 27001: who approved, when, with which notes - all in the audit log.",
      Properties: { "Octopus.Action.RunOnServer": "true", "Octopus.Action.Manual.Instructions": "Approve deployment of #{Octopus.Release.Number} (#{Octopus.Release.Channel.Name}) to #{Octopus.Deployment.Tenant.Name} Production.", "Octopus.Action.Manual.BlockConcurrentDeployments": "False" },
    }, {}),
    deployStep("LIS", chLIS),
    deployStep("EGM", chEGM),
    step("Verify COMSRV instance is running", { ActionType: "Octopus.Script", Notes: "Health check by executable path: tells the standard instance and its clones apart on the same server.", Properties: psInline(SCRIPTS["health-comsrv.ps1"]) }),
  ];
  const dp = await api("GET", `/api/${S}/projects/${P}/deploymentprocesses`);
  dp.Steps = steps.map((s) => { const old = dp.Steps.find((o) => o.Name === s.Name); if (old) { s.Id = old.Id; s.Actions[0].Id = old.Actions[0].Id; } return s; });
  await api("PUT", `/api/${S}/projects/${P}/deploymentprocesses`, dp);
  say("~ deployment process (4 steps)");

  // channel version rules (after the steps exist)
  await api("PUT", `/api/${S}/channels/${chLIS.Id}`, { ...chLIS, Rules: [{ ActionPackages: [{ DeploymentAction: "Deploy LIS COMSRV", PackageReference: "ComSrv" }], VersionRange: "[1.0,2.0)", Tag: "" }] });
  chEGM = await api("GET", `/api/${S}/channels/${chEGM.Id}`);
  await api("PUT", `/api/${S}/channels/${chEGM.Id}`, { ...chEGM, Rules: [{ ActionPackages: [{ DeploymentAction: "Deploy EGM COMSRV", PackageReference: "ComSrv" }], VersionRange: "[2.0,3.0)", Tag: "" }] });

  // ---------------------------------------------------- project variables ---
  const v = (Name, Value, Scope = {}, extra = {}) => ({ Name, Value, Type: "String", IsSensitive: false, Scope, ...extra });
  const tagScope = (variant, envName) => ({ TenantTag: [`COMSRV Variant/${variant}`], ...(envName ? { Environment: [E(envName)] } : {}) });
  const vs = await api("GET", `/api/${S}/variables/${proj.VariableSetId}`);
  vs.Variables = [
    v("ComSrv.ApplicationDirectory", "#{if Octopus.Tentacle.Agent.ApplicationDirectoryPath}#{Octopus.Tentacle.Agent.ApplicationDirectoryPath}#{else}C:\\Octopus\\Applications#{/if}"),
    v("ComSrv.InteractiveUser", "TAURIS\\svc-comsrv"),
    v("ComSrv.Simulate", "True", {}, { Description: "True while steps run on cloud demo targets. Set False on real Tentacles." }),
    // Shared by all instances of a customer + environment (clones share the database)
    v("ComSrv.Database", "LIS_DEV", tagScope("LIS", "Development")), v("ComSrv.Database", "LIS_ACC", tagScope("LIS", "Test-Acceptance")),
    v("ComSrv.Database", "EGM_DEV", tagScope("EGM", "Development")), v("ComSrv.Database", "EGM_TEST", tagScope("EGM", "Test-Acceptance")), v("ComSrv.Database", "EGM_PROD", tagScope("EGM", "Production")),
    v("ComSrv.ServerName", "TRSDB5", { Environment: [E("Development")] }),
    v("ComSrv.ServerName", "LWDBTEST", tagScope("LIS", "Test-Acceptance")),
    v("ComSrv.ServerName", "EPLUSDBTEST", tagScope("EGM", "Test-Acceptance")), v("ComSrv.ServerName", "EPLUSDB1", tagScope("EGM", "Production")),
    v("ComSrv.UserName", "comsrv_lis", tagScope("LIS")), v("ComSrv.UserName", "comsrv_egm", tagScope("EGM")),
    v("Demo.FailHealthCheck", "False", {}, { Prompt: { Label: "Demo: fail the health check?", Description: "Tick to simulate COMSRV not starting.", Required: false, DisplaySettings: { "Octopus.ControlType": "Checkbox" } } }),
  ];
  await api("PUT", `/api/${S}/variables/${proj.VariableSetId}`, vs);
  say("~ project variables (scoped by environment + tenant tag)");

  // ------------------------------------------------------------- tenants ---
  const tenantDefs = [
    { Name: "LIS", tags: ["Customer/LIS", "COMSRV Variant/LIS", "Instance Type/Primary"], envs: ["Development", "Test-Acceptance"], desc: "Loodswezen Information System" },
    { Name: "EGM", tags: ["Customer/EGM", "COMSRV Variant/EGM", "Instance Type/Primary"], envs: ["Development", "Test-Acceptance", "Production"], desc: "EGM standard COMSRV" },
    { Name: "EGM - In-Cargo", tags: ["Customer/EGM", "COMSRV Variant/EGM", "Instance Type/Clone"], envs: ["Test-Acceptance", "Production"], desc: "Clone of EGM COMSRV: same binaries, own config, separate instance on EPLUSCOM1" },
  ];
  for (const c of customers.filter((c) => c !== "LIS" && c !== "EGM")) tenantDefs.push({ Name: c, tags: [`Customer/${c}`], envs: [], desc: "Not in the pilot yet. Onboarding its COMSRV = add a channel + connect this tenant." });
  const tenants = {};
  for (const td of tenantDefs) {
    const all = await api("GET", `/api/${S}/tenants/all`);
    let t = byName(all, td.Name);
    const pe = { ...(t ? t.ProjectEnvironments : {}) };
    if (td.envs.length) pe[P] = td.envs.map(E);
    const body = { Name: td.Name, Description: td.desc, TenantTags: td.tags, ProjectEnvironments: pe };
    t = t ? await api("PUT", `/api/${S}/tenants/${t.Id}`, { ...t, ...body }) : await api("POST", `/api/${S}/tenants`, body);
    tenants[td.Name] = t;
  }
  say(`~ ${tenantDefs.length} tenants`);

  // tenant-specific values (per environment) - V2 tenant variables API
  const tv = {
    "LIS": { "ComSrv.InstallFolder": { "Development": "Comsrv\\Comsrv LIS", "Test-Acceptance": "Comsrv-U" }, "ComSrv.SoftwareCode": { "*": "LIS" }, "ComSrv.MonitorCode": { "Development": "LIS-DEV", "Test-Acceptance": "LIS-ACC" }, "ComSrv.ForcedMsqContact": { "*": "0" }, "ComSrv.ExcludeMedia": { "*": "FAX" }, "ComSrv.ForcedMedium": { "*": "0" } },
    "EGM": { "ComSrv.InstallFolder": { "Development": "Comsrv\\Comsrv EGM", "Test-Acceptance": "Comsrv\\Comsrv-test", "Production": "Comsrv\\Comsrv" }, "ComSrv.SoftwareCode": { "*": "EGM" }, "ComSrv.MonitorCode": { "Development": "EGM-DEV", "Test-Acceptance": "EGM-TST", "Production": "EGM-PRD" }, "ComSrv.ForcedMsqContact": { "*": "0" }, "ComSrv.ExcludeMedia": { "*": "NONE" }, "ComSrv.ForcedMedium": { "*": "0" } },
    "EGM - In-Cargo": { "ComSrv.InstallFolder": { "Test-Acceptance": "Comsrv\\Comsrv-in-cargo-test", "Production": "Comsrv\\Comsrv-in-cargo" }, "ComSrv.SoftwareCode": { "*": "EGM-INCARGO" }, "ComSrv.MonitorCode": { "Test-Acceptance": "INC-TST", "Production": "INC-PRD" }, "ComSrv.ForcedMsqContact": { "*": "INCARGO" }, "ComSrv.ExcludeMedia": { "*": "SMS" }, "ComSrv.ForcedMedium": { "*": "EDI" } },
  };
  for (const [tn, vals] of Object.entries(tv)) {
    const t = tenants[tn];
    const connected = tenantDefs.find((d) => d.Name === tn).envs;
    const Variables = [];
    for (const [name, byEnv] of Object.entries(vals)) for (const [en, value] of Object.entries(byEnv)) {
      Variables.push({ ProjectId: P, TemplateId: tplId(name), Value: value, Scope: { EnvironmentIds: (en === "*" ? connected : [en]).map(E) } });
    }
    await api("PUT", `/api/${S}/tenants/${t.Id}/projectvariables`, { TenantId: t.Id, Variables });
  }
  say("~ tenant variables (install folder + Comsrv.ini values per tenant/env/clone)");

  // ------------------------------------------------------------- targets ---
  const targets = [
    { Name: "TRSAPPSRV", envs: ["Development"], tenants: ["LIS", "EGM"], desc: "On-prem VM, Windows Server 2019 - shared development server" },
    { Name: "lisaccint01", envs: ["Test-Acceptance"], tenants: ["LIS"], desc: "Azure VM, Windows Server 2025 Datacenter Azure Edition" },
    { Name: "EPLUSCOM1", envs: ["Test-Acceptance", "Production"], tenants: ["EGM", "EGM - In-Cargo"], desc: "On-prem VM, Windows Server 2022 - EGM Test + Production, standard and In-Cargo instances side by side" },
  ];
  for (const td of targets) {
    const all = await api("GET", `/api/${S}/machines/all`);
    const m = byName(all, td.Name);
    const body = { Name: td.Name, Roles: ["comsrv-server", "windows-server"], EnvironmentIds: td.envs.map(E), TenantedDeploymentParticipation: "TenantedOrUntenanted", TenantIds: td.tenants.map((n) => tenants[n].Id), TenantTags: [], MachinePolicyId: mp.Id, IsDisabled: false,
      Endpoint: { CommunicationStyle: "None", DefaultWorkerPoolId: wp.Id } };
    if (m) await api("PUT", `/api/${S}/machines/${m.Id}`, { ...m, ...body, Endpoint: { ...m.Endpoint, DefaultWorkerPoolId: wp.Id } }); else await api("POST", `/api/${S}/machines`, body);
  }
  say("~ 3 deployment targets (TRSAPPSRV, lisaccint01, EPLUSCOM1)");

  // ------------------------------------------------------------ runbooks ---
  async function runbook(projectId, name, desc, tenanted, stepDefs) {
    const all = (await api("GET", `/api/${S}/projects/${projectId}/runbooks?take=100`)).Items;
    let rb = byName(all, name);
    const body = { ProjectId: projectId, Name: name, Description: desc, MultiTenancyMode: tenanted ? "Tenanted" : "Untenanted", EnvironmentScope: "All", Environments: [], DefaultGuidedFailureMode: "EnvironmentDefault",
      ConnectivityPolicy: { AllowDeploymentsToNoTargets: false, SkipMachineBehavior: "None", ExcludeUnhealthyTargets: false, TargetRoles: [] }, RunRetentionPolicy: { QuantityToKeep: 100, ShouldKeepForever: false } };
    rb = rb ? await api("PUT", `/api/${S}/runbooks/${rb.Id}`, { ...rb, ...body }) : await api("POST", `/api/${S}/runbooks`, body);
    const proc = await api("GET", `/api/${S}/runbookProcesses/${rb.RunbookProcessId}`);
    proc.Steps = stepDefs.map((sd) => { const s = step(sd.name, { ActionType: "Octopus.Script", Properties: psInline(sd.script), Notes: sd.notes || null }, sd.props || target); const old = proc.Steps.find((o) => o.Name === s.Name); if (old) { s.Id = old.Id; s.Actions[0].Id = old.Actions[0].Id; } return s; });
    await api("PUT", `/api/${S}/runbookProcesses/${rb.RunbookProcessId}`, proc);
    try { await api("POST", `/api/${S}/runbookSnapshots?publish=true`, { ProjectId: projectId, RunbookId: rb.Id, Name: `${name} - ${new Date().toISOString().slice(0, 19).replace("T", " ")}` }); say(`~ runbook ${name} (published)`); }
    catch (e) { say(`~ runbook ${name} (NOT published: ${e.message.slice(0, 120)})`); }
    return rb;
  }
  await runbook(P, "Restart COMSRV instance", "Stop by exe path, start in the interactive session, verify. Replaces the monitoring program.", true, [{ name: "Restart COMSRV", script: SCRIPTS["restart-comsrv.ps1"] }]);
  await runbook(P, "Check COMSRV health", "On-demand or scheduled health check of one tenant's COMSRV.", true, [{ name: "Check COMSRV is running", script: SCRIPTS["health-comsrv.ps1"] }]);

  const ops = await upsert(S, "projects", "Server Maintenance", { ProjectGroupId: pgOps.Id, LifecycleId: lc.Id, Slug: "server-maintenance", Description: "Machine-wide tasks across selected servers: runtimes, restarts, patches. Runbooks only.", TenantedDeploymentMode: "Untenanted", ProjectConnectivityPolicy: { AllowDeploymentsToNoTargets: false, SkipMachineBehavior: "None", ExcludeUnhealthyTargets: false, TargetRoles: [] } }, { update: false });
  const opsVs = await api("GET", `/api/${S}/variables/${ops.VariableSetId}`);
  opsVs.Variables = [
    v("HostingBundle.Version", "8.0.11", {}, { Prompt: { Label: "ASP.NET Core Hosting Bundle version", Description: "Installed machine-wide", Required: true, DisplaySettings: { "Octopus.ControlType": "Select", "Octopus.SelectOptions": "8.0.11|.NET 8.0.11 (LTS)\n9.0.0|.NET 9.0.0" } } }),
    v("HostingBundle.RestartIIS", "True", {}, { Prompt: { Label: "Restart IIS afterwards?", Description: "", Required: false, DisplaySettings: { "Octopus.ControlType": "Checkbox" } } }),
    v("ComSrv.Simulate", "True"),
  ];
  await api("PUT", `/api/${S}/variables/${ops.VariableSetId}`, opsVs);
  await runbook(ops.Id, "Install ASP.NET Core Hosting Bundle", "Machine-wide install on every server with the windows-server tag in the chosen environment. Idempotent.", false,
    [{ name: "Install Hosting Bundle", script: SCRIPTS["install-hosting-bundle.ps1"], props: { "Octopus.Action.TargetRoles": "windows-server", "Octopus.Action.MaxParallelism": "2" } }]);

  return { space: S, project: P, url: `${BASE}/app#/${S}/projects/${proj.Slug}/deployments` };
}

const run = build().then((r) => { say("DONE " + JSON.stringify(r)); return r; }).catch((e) => { say("ERROR " + e.message); throw e; });
if (!isNode) window.__tauris = { log, run, build };
