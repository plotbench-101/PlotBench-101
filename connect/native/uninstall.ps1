$ErrorActionPreference='Stop'
$key='HKCU:\Software\Google\Chrome\NativeMessagingHosts\org.plotbench.connect'
if(Test-Path $key){Remove-Item $key -Force}
$dest=Join-Path $env:LOCALAPPDATA 'PlotBenchConnect'
if(Test-Path $dest){Remove-Item $dest -Recurse -Force}
Write-Host 'Native connector removed. Remove PlotBench Connect in chrome://extensions separately.'
