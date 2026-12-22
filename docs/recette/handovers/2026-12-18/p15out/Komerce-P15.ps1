[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$root='D:\Komerce\Recette\komerce-runtime-main-efd5d4f29'
$node='D:\Komerce\Recette\runtime\node.exe'
$journal='D:\Komerce\Recette\cache\m06-permanent-f107c254bc3f57ba1c07e2eb'
$journey='D:\Komerce\Recette\cache\m06-permanent-run-ca64c966-6254-4ea2-be5e-888fc1ba9191\journey.json'
$marketReport='D:\Komerce\Recette\cache\p14bis-market-readonly-oQT7Zu\report.json'
function JournalDigest { ((Get-ChildItem -LiteralPath $journal -File -Filter '*.json' | Sort-Object Name | ForEach-Object { $_.Name+':'+(Get-FileHash -LiteralPath $_.FullName).Hash }) -join ';')+';journey:'+(Get-FileHash -LiteralPath $journey).Hash+';market:'+(Get-FileHash -LiteralPath $marketReport).Hash }
$before=JournalDigest
$j=Get-Content -LiteralPath $journey -Raw | ConvertFrom-Json
if($j.verdict -cne 'LOCAL_M06_TECHNICAL_14_OF_14' -or @($j.steps|Where-Object {$_.state -ceq 'PASS'}).Count -ne 14){throw 'P15_M06_ACQUIS_DRIFT'}
$m=Get-Content -LiteralPath $marketReport -Raw | ConvertFrom-Json
if($m.verdict -cne 'P14BIS_NATIVE_READONLY_PASS' -or ($m.rows | Where-Object {$_.pass -eq $true} | Measure-Object).Count -ne 78 -or @($m.rows).Count -ne 78 -or @($m.blocked).Count -ne 0 -or $m.businessWrites -ne 0 -or $m.checkpointWrites -ne 0){throw 'P15_P14_ACQUIS_DRIFT'}
& $node (Join-Path $PSScriptRoot 'Audit-P15.cjs') $root
if($LASTEXITCODE -ne 0){throw 'P15_SOURCE_MOCK_FAIL'}
$generated=Join-Path $PSScriptRoot 'Komerce-P15-Generated.ps1'
if(Test-Path -LiteralPath $generated){throw 'P15_GENERATED_ALREADY_EXISTS'}
& $node (Join-Path $PSScriptRoot 'Prepare-P15.cjs')
if($LASTEXITCODE -ne 0){throw 'P15_PREPARE_FAIL'}
$code=1
try {
 & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $generated
 $code=$LASTEXITCODE
} finally {
 Remove-Item -LiteralPath $generated -Force -ErrorAction SilentlyContinue
 if((JournalDigest) -cne $before){throw 'P15_ACQUIS_CHANGED'}
 Write-Host '[VERT] M06 14/14 et P14bis 78/78 conserves - preuves inchangees' -ForegroundColor Green
}
Write-Host "[RUNNER EXIT] $code"
exit $code
