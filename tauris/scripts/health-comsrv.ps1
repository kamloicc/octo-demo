# Verify that THIS tenant's / clone's COMSRV is running (matched by exe path).
$paths = Get-ComsrvPaths
Test-ComsrvHealth -ExePath $paths.ExePath
