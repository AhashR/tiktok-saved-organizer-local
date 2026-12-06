$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$extension = Join-Path $root $(if ($env:ORGANIZER_STAGE -eq '1') { 'dist\extension-staging' } else { 'dist\extension' })
$artifacts = Join-Path $root $(if ($env:ORGANIZER_STAGE -eq '1') { 'artifacts\staging' } else { 'artifacts' })
if (-not (Test-Path (Join-Path $extension 'manifest.json'))) { throw 'Run npm run build first.' }
New-Item -ItemType Directory -Force -Path $artifacts | Out-Null
$payload = Join-Path $artifacts 'TikTokSavedOrganizerLocal-extension.zip'
if (Test-Path $payload) { Remove-Item -LiteralPath $payload -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($extension, $payload, [IO.Compression.CompressionLevel]::Optimal, $false)
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'Windows .NET Framework C# compiler not found.' }
$exe = Join-Path $artifacts 'TikTokSavedOrganizerLocal-Setup.exe'
& $csc /nologo /target:winexe /platform:anycpu "/out:$exe" "/resource:$payload,Payload" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll (Join-Path $root 'installer\Setup.cs')
if ($LASTEXITCODE -ne 0) { throw 'Installer compilation failed.' }
$p = Start-Process -FilePath $exe -ArgumentList '--self-test' -Wait -PassThru
if ($p.ExitCode -ne 0) { throw 'Installer extraction self-test failed.' }
$sum = Join-Path $artifacts 'SHA256SUMS.txt'
Get-FileHash -Algorithm SHA256 $exe,$payload | ForEach-Object { '{0}  {1}' -f $_.Hash.ToLowerInvariant(),(Split-Path -Leaf $_.Path) } | Set-Content -Encoding Ascii $sum
Write-Output 'Installer payload extraction self-test passed.'
Get-ChildItem $artifacts | Select-Object Name,Length

