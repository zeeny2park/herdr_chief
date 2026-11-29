# Install or safely uninstall Herdr Chief mod set & layout on Windows
param(
  [string]$HerdrHome = $(if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $env:USERPROFILE ".config\herdr-app" }),
  [switch]$SwitchLayout,
  [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path

$ModsDir = Join-Path $HerdrHome "mods"
$LayoutsDir = Join-Path $HerdrHome "layouts"
$CrossMachineDir = Join-Path $ModsDir "cross-machine"
$TabsChiefDir = Join-Path $ModsDir "tabs-chief"
$LayoutFile = Join-Path $LayoutsDir "chief.json"

if ($Uninstall) {
  foreach ($target in @($CrossMachineDir, $TabsChiefDir, $LayoutFile)) {
    if (Test-Path $target) {
      Remove-Item -Path $target -Recurse -Force
      Write-Host "Removed $target"
    }
  }
  Write-Host "Uninstalled Herdr Chief mods and layout. User data (chief-summary.json, chief-history.json) in $HerdrHome was preserved."
  exit 0
}

function Copy-IfChanged {
  param([string]$Src, [string]$Dst)
  if (Test-Path $Dst) {
    $h1 = (Get-FileHash -Path $Src -Algorithm SHA256).Hash
    $h2 = (Get-FileHash -Path $Dst -Algorithm SHA256).Hash
    if ($h1 -eq $h2) { return }
  }
  Copy-Item -Path $Src -Destination $Dst -Force
}

New-Item -ItemType Directory -Force -Path $CrossMachineDir | Out-Null
New-Item -ItemType Directory -Force -Path $TabsChiefDir | Out-Null
New-Item -ItemType Directory -Force -Path $LayoutsDir | Out-Null

Get-ChildItem -Path (Join-Path $RepoRoot "mods\cross-machine") -File | ForEach-Object {
  Copy-IfChanged -Src $_.FullName -Dst (Join-Path $CrossMachineDir $_.Name)
}
Get-ChildItem -Path (Join-Path $RepoRoot "mods\tabs-chief") -File | ForEach-Object {
  Copy-IfChanged -Src $_.FullName -Dst (Join-Path $TabsChiefDir $_.Name)
}
Copy-IfChanged -Src (Join-Path $RepoRoot "layouts\chief.json") -Dst $LayoutFile

# Validate installed layout JSON
Get-Content -Path $LayoutFile -Raw -Encoding UTF8 | ConvertFrom-Json | Out-Null

Write-Host "Installed mods/cross-machine, mods/tabs-chief, and layouts/chief.json to $HerdrHome (user configs preserved)."

if (Get-Command herdr-app -ErrorAction SilentlyContinue) {
  Write-Host "Verifying mods with herdr-app check..."
  herdr-app check $CrossMachineDir | Out-Host
  herdr-app check $TabsChiefDir | Out-Host

  if ($SwitchLayout) {
    Write-Host "Switching active layout to 'chief'..."
    herdr-app do layout.switch --name chief | Out-Host
  } else {
    Write-Host "Next: run 'herdr-app do layout.switch --name chief' (or press Ctrl+Shift+L in Herdr and pick 'chief')."
  }
} else {
  Write-Host "Note: 'herdr-app' not found on PATH. Restart or open Herdr and switch layout to 'chief'."
}
