# Build the top-level launcher (desktop\Launcher.cs -> desktop\launcher\Launcher.exe).
# ASCII only on purpose: PowerShell 5.1 reads a BOM-less script with the system code page, so keep Chinese out of here.
# The Chinese file names ("芯工坊 SNCC.exe" / "U盘模式.exe") are given by scripts\release.mjs when it copies the exe
# into the full package. Usage (project root):
#   powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build-launcher.ps1
param()
$ErrorActionPreference = 'Stop'
$desktop = $PSScriptRoot
if (-not $desktop) { $desktop = Split-Path -Parent $MyInvocation.MyCommand.Path }
$out = Join-Path $desktop 'launcher'

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'csc.exe not found under Microsoft.NET.' }

New-Item -ItemType Directory -Force -Path $out | Out-Null
$exe = Join-Path $out 'Launcher.exe'
if (Test-Path $exe) { Remove-Item -Force $exe }

& $csc -nologo `
    -target:winexe `
    -platform:anycpu `
    "-out:$exe" `
    "-win32icon:$(Join-Path $desktop 'sncc.ico')" `
    "-win32manifest:$(Join-Path $desktop 'app.manifest')" `
    -r:System.dll `
    -r:System.Windows.Forms.dll `
    (Join-Path $desktop 'Launcher.cs')
if ($LASTEXITCODE -ne 0) { throw "compile failed (csc exit $LASTEXITCODE)" }

# Same runtime declaration as the window program: any .NET Framework 4.x is fine for this one.
$config = @'
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <startup>
    <supportedRuntime version="v4.0" />
  </startup>
</configuration>
'@
[IO.File]::WriteAllText((Join-Path $out 'Launcher.exe.config'), $config.Replace("`n", "`r`n"), (New-Object System.Text.UTF8Encoding($false)))
Write-Host ("built: " + $exe + "  " + (Get-Item $exe).Length + " bytes")
