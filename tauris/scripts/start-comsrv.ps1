# Start this COMSRV instance in the interactive session of the COMSRV user
# (GUI application: a Tentacle service in session 0 cannot show a desktop).
$paths = Get-ComsrvPaths
Start-ComsrvInteractive -ExePath $paths.ExePath -TaskName $paths.TaskName -User (P "ComSrv.InteractiveUser" "TAURIS\svc-comsrv")
