# Runbook: restart one COMSRV instance without the old monitoring program.
$paths = Get-ComsrvPaths
$user  = P "ComSrv.InteractiveUser" "TAURIS\svc-comsrv"
Write-Highlight "Restarting COMSRV for $(P 'Octopus.Deployment.Tenant.Name') on $(P 'Octopus.Machine.Name') ($($paths.InstallPath))"
Stop-ComsrvInstance -ExePath $paths.ExePath
Start-ComsrvInteractive -ExePath $paths.ExePath -TaskName $paths.TaskName -User $user
Test-ComsrvHealth -ExePath $paths.ExePath
