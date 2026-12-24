[CmdletBinding()]
param([switch]$Resume)
$ErrorActionPreference='Stop'
$root='D:\Komerce\Recette\komerce-runtime-main-efd5d4f29'
$node='D:\Komerce\Recette\runtime\node.exe'
& $node (Join-Path $PSScriptRoot 'Audit-P13.cjs') $root
if($LASTEXITCODE -ne 0){throw 'P13_TIR_A_BLANC_FAIL'}
$journal='D:\Komerce\Recette\cache\m06-permanent-f107c254bc3f57ba1c07e2eb'
function JournalDigest { ((Get-ChildItem -LiteralPath $journal -File -Filter '*.json' | Sort-Object Name | ForEach-Object { $_.Name+':'+(Get-FileHash -LiteralPath $_.FullName).Hash }) -join ';') }
$receipt=Join-Path $PSScriptRoot 'P13-Probe-PASS.json'
$manifestHash=(Get-FileHash (Join-Path $PSScriptRoot 'manifest.json')).Hash
if(!$Resume){
 if(Test-Path $receipt){Remove-Item -LiteralPath $receipt -Force}
 $before=JournalDigest
 $probe=Join-Path $PSScriptRoot 'Komerce-P13-Probe-Generated.ps1'
 if(Test-Path $probe){throw 'P13_PROBE_ALREADY_EXISTS'}
 & $node (Join-Path $PSScriptRoot 'Prepare-Probe-P13.cjs')
 if($LASTEXITCODE -ne 0){throw 'P13_PROBE_BUILD_FAILED'}
 try {
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $probe
  $code=$LASTEXITCODE
 } finally {Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue}
 if((JournalDigest) -cne $before){throw 'P13_PERMANENT_JOURNAL_CHANGED'}
 if($code -eq 0){@{manifest=$manifestHash;journal=$before;utc=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json -Compress | Set-Content -LiteralPath $receipt -Encoding UTF8;Write-Host '[VERT] Journal permanent inchange' -ForegroundColor Green}
 exit $code
}
if(!(Test-Path $receipt)){throw 'P13_NATIVE_PROBE_REQUIRED'}
$proof=Get-Content -LiteralPath $receipt -Raw | ConvertFrom-Json
if($proof.manifest -cne $manifestHash -or $proof.journal -cne (JournalDigest)){throw 'P13_NATIVE_PROBE_STALE'}
$h=Invoke-RestMethod 'http://127.0.0.1:3917/health' -TimeoutSec 20
$v=Invoke-RestMethod 'http://127.0.0.1:3917/health/version' -TimeoutSec 20
if($h.target.db_fingerprint -cne 'f107c254bc3f57ba1c07e2eb' -or $h.target.identity.komerce_env -cne 'test' -or $h.target.identity.railway_environment -or $v.commit -cne 'efd5d4f298b4ef7593257208ce7e62ecbb631896' -or $v.flags.stripe_mode -cne 'test'){throw 'LOCAL_TARGET_DRIFT'}
$marker='D:\Komerce\Recette\cache\m06-permanent-run-ca64c966-6254-4ea2-be5e-888fc1ba9191\m06-local-customs-KM-IT01-DLS9300.write-journal.json'
if(Test-Path $marker){throw 'LOCAL_CUSTOMS_WRITE_JOURNAL_EXISTS_RECONCILE_BEFORE_RETRY'}
$generated=Join-Path $PSScriptRoot 'Komerce-P13-Run-Generated.ps1'
if(Test-Path $generated){throw 'P13_GENERATED_ALREADY_EXISTS'}
& $node (Join-Path $PSScriptRoot 'Prepare-P13.cjs')
if($LASTEXITCODE -ne 0){throw 'P13_LAUNCHER_FAILED'}
try {
 & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $generated
 $code=$LASTEXITCODE
} finally {
 Remove-Item -LiteralPath $generated -Force -ErrorAction SilentlyContinue
}
exit $code
