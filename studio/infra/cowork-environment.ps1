#Requires -Version 7.0
<#
.SYNOPSIS
  Reads Cowork's own environment in a tenant, joins it to a network policy, or takes it out again.

.DESCRIPTION
  Setup runs this for the option "Private, no gateway". It only wraps Microsoft's admin module, which isn't public and
  isn't part of this repository: vendor/README.md says where to put it. None of the module's code is here.

  Setup passes its own sign-in in two environment variables, so the module never picks another account on this PC.
  The answer is one JSON object. Joining and leaving can interrupt connections in the environment for up to 30 minutes.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('read', 'join', 'leave')][string]$Action,
    [Parameter(Mandatory)][string]$TenantId,
    [Parameter(Mandatory)][string]$Module,
    [string]$EnvironmentId,
    [string]$PolicyId
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$answer = @{ error = ''; environments = @(); outcome = @() }
try {
    # What the module writes for a person to read would only get in the way of the answer.
    Import-Module $Module -Force -DisableNameChecking *> $null
    Set-CoworkAccessToken -Audience Bap -Token $env:STUDIO_POWER_TOKEN *> $null
    Set-CoworkAccessToken -Audience Arm -Token $env:STUDIO_ARM_TOKEN *> $null

    $where = @{ TenantId = $TenantId }
    if ($EnvironmentId) { $where.KnownEnvironmentId = $EnvironmentId }
    $quiet = @{ WarningAction = 'SilentlyContinue'; InformationAction = 'SilentlyContinue' }

    if ($Action -eq 'join') {
        $answer.outcome = @(Set-CoworkVNetPolicy @where @quiet -PolicyArmId $PolicyId -Confirm:$false)
    }
    elseif ($Action -eq 'leave') {
        $answer.outcome = @(Remove-CoworkVNetPolicy @where @quiet -Confirm:$false)
    }
    $answer.outcome = @($answer.outcome | Select-Object Action, Result, Detail, Hint)
    $answer.environments = @(Get-CoworkEnvironment @where @quiet | ForEach-Object {
            @{
                id       = $_.EnvironmentId
                geo      = $_.Location
                region   = $_.AzureRegion
                status   = "$($_.LinkStatus)"
                policyId = "$($_.PolicyArmId)"
            }
        })
}
catch {
    $answer.error = "$($_.Exception.Message)"
}
$answer | ConvertTo-Json -Depth 4 -Compress
