$ErrorActionPreference = 'Stop'

$ManifestUrl = if ($env:SCRIPTDECK_MANIFEST_URL) {
  $env:SCRIPTDECK_MANIFEST_URL
} else {
  'https://github.com/arashi-dev/scriptdeck/releases/latest/download/latest.json'
}

$ScriptDeckHome = if ($env:SCRIPTDECK_HOME) {
  $env:SCRIPTDECK_HOME
} else {
  Join-Path $HOME '.scriptdeck'
}

function Fail-Install([string]$Message) {
  Write-Error "[scriptdeck install error] $Message"
  exit 1
}

# 1. Verify Node.js >= 18
$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
  Fail-Install 'Node.js >= 18 is required but was not found on PATH. Install Node.js 18+ from https://nodejs.org/ and retry.'
}

$NodeVerRaw = (& $NodeCmd.Source -p "process.versions.node" 2>$null)
if (-not $NodeVerRaw) {
  Fail-Install 'Unable to query Node.js version.'
}
$NodeMajor = [int]($NodeVerRaw.Split('.')[0])
if ($NodeMajor -lt 18) {
  Fail-Install "Node.js >= 18 is required (detected v$NodeVerRaw). Please upgrade Node.js and retry."
}

# 2. Resolve Windows architecture key
$ArchName = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
$PlatArch = switch ($ArchName) {
  'x64'   { 'x64' }
  'arm64' { 'arm64' }
  default { 'x64' }
}
$PlatformKey = "win32-$PlatArch"

Write-Host "[scriptdeck] Installing for $PlatformKey into $ScriptDeckHome..." -ForegroundColor Cyan

$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("scriptdeck-install-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $TempDir -Force | Out-Null

try {
  $Manifest = Invoke-RestMethod -Uri $ManifestUrl -Headers @{ Accept = 'application/json' }
  if (-not $Manifest -or -not $Manifest.version) {
    Fail-Install "Invalid release manifest returned from $ManifestUrl"
  }

  $Version = ([string]$Manifest.version).Trim() -replace '^[vV]', ''
  $Asset = $Manifest.platforms.$PlatformKey
  if (-not $Asset -and $PlatformKey -eq 'win32-arm64') {
    $Asset = $Manifest.platforms.'win32-x64'
  }
  if (-not $Asset -or -not $Asset.url -or -not $Asset.sha256) {
    Fail-Install "No release archive available for platform '$PlatformKey'"
  }

  $ArchiveExt = if ([string]$Asset.url -match '\.tar\.gz$') { 'tar.gz' } else { 'zip' }
  $ArchiveFile = Join-Path $TempDir "scriptdeck-$Version-$PlatformKey.$ArchiveExt"

  Write-Host "[scriptdeck] Downloading v$Version..." -ForegroundColor Cyan
  Invoke-WebRequest -Uri $Asset.url -OutFile $ArchiveFile -UseBasicParsing

  # 3. Verify SHA-256 checksum
  $ExpectedSha = ([string]$Asset.sha256).Trim().ToLowerInvariant()
  $Sha256 = [System.Security.Cryptography.SHA256]::Create()
  try {
    $Stream = [System.IO.File]::OpenRead($ArchiveFile)
    try {
      $HashBytes = $Sha256.ComputeHash($Stream)
    } finally {
      $Stream.Dispose()
    }
  } finally {
    $Sha256.Dispose()
  }
  $ActualSha = ([BitConverter]::ToString($HashBytes) -replace '-', '').ToLowerInvariant()
  if ($ActualSha -ne $ExpectedSha) {
    Fail-Install "SHA-256 verification failed! Expected $ExpectedSha, got $ActualSha"
  }
  Write-Host "[scriptdeck] Checksum verified ($ActualSha)." -ForegroundColor Green

  # 4. Extract into staging directory and move cleanly into versions/<version>
  $VersionsDir = Join-Path $ScriptDeckHome 'versions'
  $StagingDir = Join-Path $VersionsDir (".staging-$Version-" + $PID)
  $TargetDir = Join-Path $VersionsDir $Version

  New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null
  if ($ArchiveExt -eq 'zip') {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory($ArchiveFile, $StagingDir)
  } else {
    & tar -xzf $ArchiveFile -C $StagingDir
    if ($LASTEXITCODE -ne 0) {
      Fail-Install "Failed to extract $ArchiveFile"
    }
  }

  $RuntimeManifestPath = Join-Path $StagingDir 'runtime-manifest.json'
  if (-not (Test-Path $RuntimeManifestPath)) {
    $RuntimeJson = @{
      version = $Version
      installedAt = [DateTime]::UtcNow.ToString('o')
    } | ConvertTo-Json
    [System.IO.File]::WriteAllText($RuntimeManifestPath, $RuntimeJson, [System.Text.UTF8Encoding]::new($false))
  }

  if (Test-Path $TargetDir) {
    Remove-Item -Path $TargetDir -Recurse -Force
  }
  Move-Item -Path $StagingDir -Destination $TargetDir -Force

  # 5. Add ~/.scriptdeck/bin to Windows User PATH and current session
  $BinDir = Join-Path $ScriptDeckHome 'bin'
  New-Item -ItemType Directory -Path $BinDir -Force | Out-Null

  if (-not $env:SCRIPTDECK_SKIP_PATH_UPDATE) {
    $UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $Segments = if ($UserPath) { $UserPath.Split(';', [System.StringSplitOptions]::RemoveEmptyEntries) } else { @() }
    $AlreadyPresent = $Segments | Where-Object { $_.TrimEnd('\').Equals($BinDir.TrimEnd('\'), [System.StringComparison]::OrdinalIgnoreCase) }
    if (-not $AlreadyPresent) {
      $NewUserPath = (@($BinDir) + $Segments) -join ';'
      [Environment]::SetEnvironmentVariable('Path', $NewUserPath, 'User')
    }
  }
  $env:Path = "$BinDir;$env:Path"
  $env:SCRIPTDECK_HOME = $ScriptDeckHome

  # 6. Execute staged setup-agent.js
  $SetupScript = Join-Path (Join-Path $TargetDir 'scripts') 'setup-agent.js'
  if (-not (Test-Path $SetupScript)) {
    Fail-Install "Staged setup script not found at $SetupScript"
  }

  & $NodeCmd.Source $SetupScript @args
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }

  Write-Host "`n[scriptdeck] Installed v$Version at $TargetDir" -ForegroundColor Green
  Write-Host "[scriptdeck] Note: open new terminal tabs if PATH was updated for the first time." -ForegroundColor DarkGray
} finally {
  if (Test-Path $TempDir) {
    Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
