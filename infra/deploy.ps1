<#
.SYNOPSIS
  Builds and deploys Grid Pulse Europe MCP (endpoint /energy/mcp) to Azure Container Apps with the Azure CLI.
  Idempotent: re-run it to ship a new version.

.DESCRIPTION
  One always-on replica (0.25 vCPU / 0.5 GiB, consumption plan) plus an Azure Container Registry (Basic).
  The image is built in Azure (az acr build), so no local Docker is needed. Requires the Azure CLI with the
  containerapp extension (az extension add -n containerapp) and a signed-in account (az login).

.EXAMPLE
  ./infra/deploy.ps1                                   # build + deploy with the defaults below
  ./infra/deploy.ps1 -ResourceGroup rg-energy -Location northeurope
  ./infra/deploy.ps1 -SkipBuild                        # deploy the current dist/
#>
param(
  [string]$ResourceGroup = "rg-grid-pulse-europe",
  [string]$Location = "westeurope",
  [string]$EnvironmentName = "cae-grid-pulse-europe",
  [string]$AppName = "grid-pulse-europe",
  # Globally unique; empty = reuse the registry in the resource group or create gridpulse<random>
  [string]$RegistryName = "",
  [string]$Cpu = "0.25",
  [string]$Memory = "0.5Gi",
  # Optional Gridomics API key (the API also works anonymously with lower rate limits)
  [string]$GridomicsApiKey = $env:GRIDOMICS_API_KEY,
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Invoke-Az {
  # Plain (non-advanced) function so az flags like -o / -n are not parsed as PowerShell common parameters
  $out = & az @args 2>&1
  if ($LASTEXITCODE -ne 0) { throw "az $($args -join ' ') failed:`n$(($out | Out-String) -replace '(?i)(gridomics-api-key=)\S+', '$1***')" }
  # Drop stderr warnings (e.g. preview-extension notices) so callers only parse real output
  return $out | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] }
}

$account = Invoke-Az account show --query "{name:name, user:user.name}" -o json | ConvertFrom-Json
Write-Host "Subscription: $($account.name)  ($($account.user))" -ForegroundColor Cyan

# 1. Resource group + registry
if ((& az group exists -n $ResourceGroup) -ne "true") {
  Invoke-Az group create -n $ResourceGroup -l $Location -o none | Out-Null
}
if (-not $RegistryName) {
  $RegistryName = (& az acr list -g $ResourceGroup --query "[0].name" -o tsv 2>$null)
  if (-not $RegistryName) { $RegistryName = "gridpulse$(Get-Random -Minimum 10000 -Maximum 99999)" }
}
if (-not (& az acr show -g $ResourceGroup -n $RegistryName -o tsv --query name 2>$null)) {
  Write-Host "Creating container registry $RegistryName (Basic)..."
  Invoke-Az acr create -g $ResourceGroup -n $RegistryName --sku Basic -l $Location --admin-enabled false -o none | Out-Null
}
$registryServer = (Invoke-Az acr show -g $ResourceGroup -n $RegistryName --query loginServer -o tsv).Trim()

# 2. Build + stage (the server is a single bundled file, so the image needs no npm install)
if (-not $SkipBuild) {
  Write-Host "Building..." -ForegroundColor Cyan
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "Build failed" }
}
$stage = Join-Path ([System.IO.Path]::GetTempPath()) "grid-pulse-europe-deploy"
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force "$stage/dist/web" | Out-Null
Copy-Item dist/server.mjs "$stage/dist/"
Copy-Item dist/web/*.html "$stage/dist/web/"
Copy-Item "$PSScriptRoot/Dockerfile" "$stage/Dockerfile"
$buildId = [guid]::NewGuid().ToString("N")
@{ buildId = $buildId } | ConvertTo-Json | Set-Content "$stage/dist/build.json" -Encoding utf8
@{ name = "grid-pulse-europe-mcp"; version = "1.0.0"; private = $true; type = "module"; scripts = @{ start = "node dist/server.mjs" } } |
  ConvertTo-Json | Set-Content "$stage/package.json" -Encoding utf8

# 3. Image (built in Azure, no local Docker)
$image = "$registryServer/grid-pulse-europe:$($buildId.Substring(0, 12))"
Write-Host "Building image $image in ACR..." -ForegroundColor Cyan
Invoke-Az acr build -r $RegistryName -t $image.Substring($registryServer.Length + 1) --no-logs $stage -o none | Out-Null

# 4. Container Apps environment (consumption only; no Log Analytics to avoid ingestion cost)
$envState = (& az containerapp env show -g $ResourceGroup -n $EnvironmentName --query properties.provisioningState -o tsv 2>$null)
if ($envState -eq "Failed") {
  Write-Host "Removing failed environment $EnvironmentName..."
  Invoke-Az containerapp env delete -g $ResourceGroup -n $EnvironmentName -y -o none | Out-Null
  $envState = $null
}
if (-not $envState) {
  Write-Host "Creating Container Apps environment $EnvironmentName..."
  Invoke-Az containerapp env create -g $ResourceGroup -n $EnvironmentName -l $Location --logs-destination none -o none | Out-Null
}
$domain = (Invoke-Az containerapp env show -g $ResourceGroup -n $EnvironmentName --query properties.defaultDomain -o tsv).Trim()
$base = "https://$AppName.$domain"

$envVars = @("NODE_ENV=production", "PORT=3001", "PUBLIC_BASE_URL=$base")
$secretArgs = @()
if ($GridomicsApiKey) {
  $secretArgs = @("gridomics-api-key=$GridomicsApiKey")
  $envVars += "GRIDOMICS_API_KEY=secretref:gridomics-api-key"
}

# 5. Container app: one always-on replica (no cold starts), HTTPS ingress, image pulled with its managed identity
$appExists = [bool](& az containerapp show -g $ResourceGroup -n $AppName --query name -o tsv 2>$null)
if (-not $appExists) {
  Write-Host "Creating container app $AppName..." -ForegroundColor Cyan
  $createArgs = @("containerapp", "create", "-g", $ResourceGroup, "-n", $AppName, "--environment", $EnvironmentName, "--image", $image,
    "--registry-server", $registryServer, "--registry-identity", "system",
    "--ingress", "external", "--target-port", "3001", "--cpu", $Cpu, "--memory", $Memory, "--min-replicas", "1", "--max-replicas", "1")
  if ($secretArgs) { $createArgs += @("--secrets") + $secretArgs }
  Invoke-Az @createArgs --env-vars @envVars -o none | Out-Null
} else {
  Write-Host "Updating container app $AppName..." -ForegroundColor Cyan
  if ($secretArgs) { Invoke-Az containerapp secret set -g $ResourceGroup -n $AppName --secrets @secretArgs -o none | Out-Null }
  Invoke-Az containerapp update -g $ResourceGroup -n $AppName --image $image --cpu $Cpu --memory $Memory `
    --min-replicas 1 --max-replicas 1 --set-env-vars @envVars -o none | Out-Null
}

# 6. Verify: wait for the new revision, then run an MCP initialize against every endpoint
$ok = $false
for ($i = 0; $i -lt 60 -and -not $ok; $i++) {
  try {
    $h = Invoke-RestMethod "$base/healthz" -TimeoutSec 20
    # The old revision keeps answering until the restart completes
    $ok = $h.status -eq "ok" -and $h.build -eq $buildId
    if (-not $ok) { Start-Sleep 5 }
  } catch { Start-Sleep 5 }
}
if (-not $ok) { throw "Health check failed for $base/healthz" }
$init = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"deploy-check","version":"1"}}}'
$servers = @($h.servers)
foreach ($s in $servers) {
  $r = Invoke-WebRequest "$base$($s.path)" -Method Post -Body $init -ContentType "application/json" `
    -Headers @{ Accept = "application/json, text/event-stream" } -UseBasicParsing
  if ($r.Content -notmatch '"serverInfo"') { throw "MCP initialize failed for $($s.path): $($r.Content)" }
}

Write-Host ""
Write-Host "Deployed $AppName (Container Apps, image $image)" -ForegroundColor Green
foreach ($s in $servers) { Write-Host ("  {0,-26}: $base$($s.path)" -f $s.title) }
Write-Host "  Preview host              : $base/preview"
Write-Host "  Health                    : $base/healthz"

# 7. Microsoft 365 Copilot (Cowork) plugin package pointing at this deployment
node scripts/build-cowork-package.mjs $base
