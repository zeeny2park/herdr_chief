# Install Herdr Chief mod set & layout on Windows
param(
  [string]$HerdrHome = $(if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $env:USERPROFILE ".config\herdr-app" }),
  [switch]$SwitchLayout
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path

$ModsDir = Join-Path $HerdrHome "mods"
$LayoutsDir = Join-Path $HerdrHome "layouts"

New-Item -ItemType Directory -Force -Path (Join-Path $ModsDir "cross-machine") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $ModsDir "tabs-chief") | Out-Null
New-Item -ItemType Directory -Force -Path $LayoutsDir | Out-Null

Copy-Item (Join-Path $RepoRoot "mods\cross-machine\*") (Join-Path $ModsDir "cross-machine\") -Force
Copy-Item (Join-Path $RepoRoot "mods\tabs-chief\*") (Join-Path $ModsDir "tabs-chief\") -Force
Copy-Item (Join-Path $RepoRoot "layouts\chief.json") (Join-Path $LayoutsDir "chief.json") -Force

Write-Host "Installed mods/cross-machine, mods/tabs-chief, and layouts/chief.json to $HerdrHome"

if (Get-Command herdr-app -ErrorAction SilentlyContinue) {
  Write-Host "Verifying mods with herdr-app check..."
  herdr-app check (Join-Path $ModsDir "cross-machine") | Out-Host
  herdr-app check (Join-Path $ModsDir "tabs-chief") | Out-Host

  if ($SwitchLayout) {
    Write-Host "Switching active layout to 'chief'..."
    herdr-app do layout.switch --name chief | Out-Host
  } else {
    Write-Host "Next: run 'herdr-app do layout.switch --name chief' (or press Ctrl+Shift+L in Herdr and pick 'chief')."
  }
} else {
  Write-Host "Note: 'herdr-app' not found on PATH. Restart or open Herdr and switch layout to 'chief'."
}
