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
