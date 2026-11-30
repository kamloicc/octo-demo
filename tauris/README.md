# Tauris BV pilot (Demo 2, 30 Nov 2026)

Builds a **Tauris Pilot** space: one tenanted project "PowerBuilder COMSRV" that replaces the
per-variant COMSRV projects (LIS, EGM, ...) and their clones.

- Channels per variant (LIS 1.x, EGM 2.x) keep independent packages, versions and release cycles
- Tenants = customers; a clone (EGM - In-Cargo) is its own tenant
- Comsrv.ini rendered per tenant/environment/clone (Substitute Variables in Templates)
- Script module "COMSRV Tools": stop by exe path, start in interactive session (scheduled task), health check
- Runbooks: Restart COMSRV instance, Check COMSRV health, Install ASP.NET Core Hosting Bundle
- Machine policy with a custom COMSRV health check

## Run it

Browser: open a signed-in Octopus tab, paste build-tauris.js into the console.
Node 18+: `OCTOPUS_URL=https://x.octopus.app OCTOPUS_API_KEY=API-... node build-tauris.js`

Re-runnable (objects found by name and updated). Then create releases: release version = package
version (1.86.0, 2.80.0). Steps run on Cloud Region targets in simulation; set ComSrv.Simulate = False
on real Tentacles.

`scripts/` holds every PowerShell script; `build-tauris.template.js` + scripts -> `build-tauris.js`.
`packages/` holds the demo zips (the builder also generates them in place).

## v2 (applied in the instance on 30 Nov, 10:15)

- Imported Tauris' own step templates (Process - Stop and Verify Termination, Process - Confirm running)
  and added "COMSRV - Stop instance and verify termination" / "COMSRV - Confirm instance running",
  which match by exe path (scripts/tpl-*.ps1). Stopping by process name would also stop clones.
- Process is now: Approve (Prod) > Stop instance [template] > Deploy LIS / Deploy EGM >
  Start in interactive session (scripts/start-comsrv.ps1) > Confirm running [template].
- Runbook "Install PowerBuilder runtime" (Server Maintenance), package Tauris.PowerBuilder.Runtime.
- Note: build-tauris.js still creates the v1 process; the v2 changes were applied on top through the API.
