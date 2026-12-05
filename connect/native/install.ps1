param([Parameter(Mandatory=$true)][ValidatePattern('^[a-p]{32}$')][string]$ExtensionId)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$dest = Join-Path $env:LOCALAPPDATA 'PlotBenchConnect'
New-Item -ItemType Directory -Force -Path $dest | Out-Null
if (!(Test-Path '.\dist\plotbench-host.exe')) {
    py -3 -m venv .buildenv
    if ($LASTEXITCODE -ne 0) { throw 'Python 3 is required to build the connector.' }
    & '.\.buildenv\Scripts\python.exe' -m pip install originpro pyinstaller
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
    & '.\.buildenv\Scripts\python.exe' -m PyInstaller --noconfirm --clean --onefile --console --collect-all originpro --collect-all OriginExt --name plotbench-host host.py
    if ($LASTEXITCODE -ne 0) { throw 'Native host build failed.' }
}
$exe = Join-Path $dest 'plotbench-host.exe'
Copy-Item '.\dist\plotbench-host.exe' $exe -Force
$manifest = @{
    name='org.plotbench.connect'
    description='PlotBench Origin connector'
    path=$exe
    type='stdio'
    allowed_origins=@("chrome-extension://$ExtensionId/")
}
$manifestPath = Join-Path $dest 'host.json'
$manifest | ConvertTo-Json -Depth 4 | Set-Content -Path $manifestPath -Encoding ASCII
$key='HKCU:\Software\Google\Chrome\NativeMessagingHosts\org.plotbench.connect'
New-Item -Path $key -Force | Out-Null
Set-Item -Path $key -Value $manifestPath
Write-Host 'Installed for current Windows user. Reload extension and run Check native connector.'
