#Requires -Version 7
<#
.SYNOPSIS
  Re-apply the Project Insights star-schema relationships and KPI measures to a
  Fabric (Direct Lake) semantic model via the Fabric REST API (TMDL updateDefinition).

.DESCRIPTION
  This is the one-shot version of the modelling work the dashboard depends on. The
  Overview tab issues a single DAX query (packages/frontend/src/queries/portfolio.ts)
  that relies on:
    * 9 single-direction relationships (dim -> fact, plus services bridge), and
    * 6 KPI measures on fact_project_financials (with Power BI format strings).
  Run this to restore all of that in one go after you rebuild the semantic model.

  WHAT IT DOES NOT DO (read this):
    * It does NOT create or restore your Fabric capacity / Power BI trial.
    * It does NOT create the lakehouse or the semantic model.
    * If your trial merely lapses and you later re-attach capacity, the model's
      stored definition (these relationships/measures included) normally survives,
      so you may not need this at all.
    * You only need this when you DELETE and RE-CREATE the Direct Lake model from
      scratch over 'projectdatalake'. Recreate that model first (all dim_*/fact_*
      tables present), then run this.

  It is IDEMPOTENT: relationships.tmdl is overwritten with the known-good set, and
  the measures are inserted only if they are not already there. Safe to re-run.

.PARAMETER WorkspaceId
  GUID of the Fabric workspace that holds the semantic model.

.PARAMETER SemanticModelId
  GUID (item id) of the recreated semantic model. NOTE: a recreated model gets a NEW
  id — copy it from the model's URL in the Fabric portal, or from `rayfin.yml`
  (connectors[].config.itemId) once you re-bind the connector.

.PARAMETER FactTable
  The table that carries the measures. Default: fact_project_financials.

.PARAMETER DryRun
  Fetch + compute the change and print a summary, but DO NOT call updateDefinition.
  Use this first to confirm the token, the model and the part paths are right.

.EXAMPLE
  ./scripts/setup-semantic-model.ps1 -WorkspaceId <ws-guid> -SemanticModelId <model-guid> -DryRun
  ./scripts/setup-semantic-model.ps1 -WorkspaceId <ws-guid> -SemanticModelId <model-guid>

.NOTES
  Auth: uses your Azure CLI login. Run `az login` first (any account that can edit the
  model). The script mints a Fabric-scoped token with:
    az account get-access-token --resource https://api.fabric.microsoft.com
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$WorkspaceId,
  [Parameter(Mandatory)][string]$SemanticModelId,
  [string]$FactTable = 'fact_project_financials',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$ApiBase = 'https://api.fabric.microsoft.com/v1'

# ---------------------------------------------------------------------------
# 1. The content to ensure is present (built with real tabs — TMDL is tab-indented)
# ---------------------------------------------------------------------------

# 9 relationships. Single direction (many-side -> one-side). The GUIDs are arbitrary
# but must be unique; these fixed ones keep re-runs stable.
$Relationships = @(
  @{ id = 'a1111111-1111-1111-1111-111111111111'; from = 'dim_projects.customer_id';            to = 'dim_customers.customer_id' }
  @{ id = 'a2222222-2222-2222-2222-222222222222'; from = 'fact_project_financials.project_id';   to = 'dim_projects.project_id' }
  @{ id = 'a3333333-3333-3333-3333-333333333333'; from = 'fact_project_outcomes.project_id';     to = 'dim_projects.project_id' }
  @{ id = 'a4444444-4444-4444-4444-444444444444'; from = 'fact_project_milestones.project_id';   to = 'dim_projects.project_id' }
  @{ id = 'a5555555-5555-5555-5555-555555555555'; from = 'fact_project_risks.project_id';        to = 'dim_projects.project_id' }
  @{ id = 'a6666666-6666-6666-6666-666666666666'; from = 'fact_project_services.project_id';     to = 'dim_projects.project_id' }
  @{ id = 'a7777777-7777-7777-7777-777777777777'; from = 'fact_payment_milestones.project_id';   to = 'dim_projects.project_id' }
  @{ id = 'a8888888-8888-8888-8888-888888888888'; from = 'fact_customer_testimonials.project_id'; to = 'dim_projects.project_id' }
  @{ id = 'a9999999-9999-9999-9999-999999999999'; from = 'fact_project_services.service_code';   to = 'dim_services_catalog.service_code' }
)

$RelationshipsTmdl = ($Relationships | ForEach-Object {
  "relationship $($_.id)`n`tfromColumn: $($_.from)`n`ttoColumn: $($_.to)`n"
}) -join "`n"

# 6 KPI measures (live on the fact table; some reference dim_projects columns).
# Note: single-quoted format strings keep the backslash and the embedded quotes literal.
$Measures = @(
  @{ name = 'Total Contract Value';    expr = 'SUM(fact_project_financials[contracted_value_usd])';        format = '\$#,0' }
  @{ name = 'Project Count';           expr = 'DISTINCTCOUNT(dim_projects[project_id])';                   format = '0' }
  @{ name = 'Avg Gross Margin %';      expr = 'AVERAGE(fact_project_financials[final_gross_margin_pct])';   format = '0.0"%"' }
  @{ name = 'Avg Cost Variance %';     expr = 'AVERAGE(fact_project_financials[cost_variance_pct])';        format = '0.0"%"' }
  @{ name = 'On-Time Delivery %';      expr = 'DIVIDE(CALCULATE(DISTINCTCOUNT(dim_projects[project_id]), dim_projects[on_time] = TRUE()), DISTINCTCOUNT(dim_projects[project_id]))'; format = '0.0%' }
  @{ name = 'Avg Client Satisfaction'; expr = 'AVERAGE(dim_projects[client_satisfaction_score])';           format = '0.0' }
)

$MeasuresBlock = ($Measures | ForEach-Object {
  "`tmeasure '$($_.name)' = $($_.expr)`n`t`tformatString: $($_.format)`n"
}) -join "`n"

# ---------------------------------------------------------------------------
# 2. Helpers
# ---------------------------------------------------------------------------
function ConvertTo-B64([string]$text) {
  [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text))
}
function ConvertFrom-B64([string]$b64) {
  [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
}

# POST a Fabric request and resolve the long-running-operation if it returns 202.
# Returns the parsed JSON result (for getDefinition) or $null (for updateDefinition).
function Invoke-FabricLro {
  param([string]$Uri, [string]$Body)

  $args = @{ Method = 'Post'; Uri = $Uri; Headers = $Script:Headers; SkipHttpErrorCheck = $true }
  if ($Body) { $args.ContentType = 'application/json'; $args.Body = $Body }
  $resp = Invoke-WebRequest @args

  if ($resp.StatusCode -eq 200) {
    if ($resp.Content) { return ($resp.Content | ConvertFrom-Json) }
    return $null
  }
  if ($resp.StatusCode -ne 202) {
    throw "Fabric API returned $($resp.StatusCode): $($resp.Content)"
  }

  # 202 -> poll the operation at the Location header
  $op = $resp.Headers['Location']; if ($op -is [array]) { $op = $op[0] }
  $retry = 2; try { $retry = [int]$resp.Headers['Retry-After'][0] } catch {}
  if ($retry -lt 2) { $retry = 2 }

  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds $retry
    $state = Invoke-RestMethod -Method Get -Uri $op -Headers $Script:Headers
    switch ($state.status) {
      'Succeeded' {
        # getDefinition exposes its payload at <operation>/result; updateDefinition has none.
        try { return (Invoke-RestMethod -Method Get -Uri "$op/result" -Headers $Script:Headers) }
        catch { return $null }
      }
      'Failed' { throw "Operation failed: $($state | ConvertTo-Json -Depth 8)" }
    }
  }
  throw "Operation did not complete after $([int]($retry*90))s."
}

# ---------------------------------------------------------------------------
# 3. Authenticate
# ---------------------------------------------------------------------------
Write-Host "Getting a Fabric token via Azure CLI..." -ForegroundColor Cyan
$token = az account get-access-token --resource https://api.fabric.microsoft.com --query accessToken -o tsv
if ([string]::IsNullOrWhiteSpace($token)) { throw "No token. Run 'az login' first." }
$Script:Headers = @{ Authorization = "Bearer $token" }

$modelUri = "$ApiBase/workspaces/$WorkspaceId/semanticModels/$SemanticModelId"

# ---------------------------------------------------------------------------
# 4. Fetch the current definition (TMDL parts)
# ---------------------------------------------------------------------------
Write-Host "Fetching the semantic model definition..." -ForegroundColor Cyan
$def = Invoke-FabricLro -Uri "$modelUri/getDefinition?format=TMDL"
$parts = @($def.definition.parts)
if (-not $parts) { throw "No definition parts returned. Check the workspace/model ids and that the model is TMDL." }
Write-Host ("  {0} parts found." -f $parts.Count)

# ---------------------------------------------------------------------------
# 5. Build the new parts: drop .platform, overwrite relationships, inject measures
# ---------------------------------------------------------------------------
$relPath  = 'definition/relationships.tmdl'
$factGlob = "*tables/$FactTable.tmdl"
$didRel = $false; $didMeasures = $false; $measuresAlready = $false

$newParts = [System.Collections.Generic.List[object]]::new()
foreach ($p in $parts) {
  if ($p.path -eq '.platform') { continue }  # metadata part — must be excluded from updateDefinition

  if ($p.path -eq $relPath) {
    $newParts.Add([pscustomobject]@{ path = $relPath; payload = (ConvertTo-B64 $RelationshipsTmdl); payloadType = 'InlineBase64' })
    $didRel = $true
    continue
  }

  if ($p.path -like $factGlob) {
    $txt = ConvertFrom-B64 $p.payload
    if ($txt -match "measure 'Total Contract Value'") {
      $measuresAlready = $true
    } else {
      # insert the measures just before the table's 'partition' line
      $lines = $txt -split "`r?`n"
      $idx = ($lines | Select-String -Pattern '^\tpartition ' | Select-Object -First 1).LineNumber
      if ($idx) {
        $before = $lines[0..($idx-2)]
        $after  = $lines[($idx-1)..($lines.Count-1)]
        $txt = (($before -join "`n") + "`n" + $MeasuresBlock + "`n" + ($after -join "`n"))
      } else {
        $txt = $txt.TrimEnd() + "`n`n" + $MeasuresBlock  # no partition line found — append
      }
      $didMeasures = $true
    }
    $newParts.Add([pscustomobject]@{ path = $p.path; payload = (ConvertTo-B64 $txt); payloadType = 'InlineBase64' })
    continue
  }

  # unchanged part — pass through verbatim
  $newParts.Add([pscustomobject]@{ path = $p.path; payload = $p.payload; payloadType = 'InlineBase64' })
}

# relationships.tmdl may not exist yet on a freshly built model — add it.
if (-not $didRel) {
  $newParts.Add([pscustomobject]@{ path = $relPath; payload = (ConvertTo-B64 $RelationshipsTmdl); payloadType = 'InlineBase64' })
  $didRel = $true
}

if (-not ($newParts.path -like $factGlob)) {
  throw "Could not find the '$FactTable' table part. Pass -FactTable if your table is named differently."
}

# ---------------------------------------------------------------------------
# 6. Report, then apply (unless -DryRun)
# ---------------------------------------------------------------------------
Write-Host ""
Write-Host "Plan:" -ForegroundColor Yellow
Write-Host ("  relationships.tmdl : {0} ({1} relationships)" -f ($(if ($didRel) {'set'} else {'unchanged'})), $Relationships.Count)
Write-Host ("  measures on {0} : {1}" -f $FactTable, $(if ($measuresAlready) {'already present (skipped)'} elseif ($didMeasures) {"adding $($Measures.Count)"} else {'n/a'}))
Write-Host ("  parts to send      : {0} (.platform excluded)" -f $newParts.Count)

if ($DryRun) {
  Write-Host ""
  Write-Host "DRY RUN — not calling updateDefinition. Relationships that would be written:" -ForegroundColor Magenta
  $Relationships | ForEach-Object { Write-Host ("    {0}  ->  {1}" -f $_.from, $_.to) }
  Write-Host "  Measures:" -ForegroundColor Magenta
  $Measures | ForEach-Object { Write-Host ("    {0}  [{1}]" -f $_.name, $_.format) }
  return
}

$body = @{ definition = @{ parts = $newParts } } | ConvertTo-Json -Depth 20
Write-Host ""
Write-Host "Applying via updateDefinition..." -ForegroundColor Cyan
Invoke-FabricLro -Uri "$modelUri/updateDefinition" -Body $body | Out-Null

Write-Host "Done. Relationships + measures are on the model." -ForegroundColor Green
Write-Host ""
Write-Host "Verify with a DAX query (Fabric portal > model > 'Query' or via executeQueries), e.g.:"
Write-Host "  EVALUATE ROW(\"Contract\", [Total Contract Value], \"OnTime\", [On-Time Delivery %])"
