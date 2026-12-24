[CmdletBinding()]
param(
 [string]$Worktree='D:\Komerce\Promotion-V44',
 [string]$ExportRoot='D:\Komerce\Exports',
 [switch]$Rollback,
 [string]$BackupDir=''
)
$ErrorActionPreference='Stop'
$node='D:\Komerce\Recette\runtime\node.exe'
$tool=Join-Path $PSScriptRoot 'tools\package-apply.cjs'
$payload=Join-Path $PSScriptRoot 'payload'
$pre=Join-Path $PSScriptRoot 'pre-hashes.json'
$manifest=Join-Path $PSScriptRoot 'manifest.sha256'
$ts=Get-Date -Format 'yyyyMMdd-HHmmss'
$bilan=[ordered]@{lot='V44-LOT-B';at=$ts;worktree=$Worktree;steps=@();verdict='NOT_RUN'}
function Step($name,$state,$detail){$script:bilan.steps+=[ordered]@{step=$name;state=$state;detail=$detail};$c=if($state -in @('OK','ACQUIS','PASS')){'Green'}elseif($state -eq 'RESERVE'){'Yellow'}else{'Red'};Write-Host ('['+$state+'] '+$name+' - '+$detail) -ForegroundColor $c}
function Require($ok,[string]$code){if(!$ok){throw $code}}
try{
 # 1. preconditions
 Require (Test-Path -LiteralPath $node) 'LOT_B_NODE_MISSING'
 Require ((Test-Path -LiteralPath $tool) -and (Test-Path -LiteralPath $payload) -and (Test-Path -LiteralPath $pre) -and (Test-Path -LiteralPath $manifest)) 'LOT_B_PACKAGE_INCOMPLETE'
 Require (Test-Path -LiteralPath (Join-Path $Worktree '.git')) 'LOT_B_WORKTREE_NOT_GIT'
 Require (!(@(Get-ChildItem Env: | Where-Object {$_.Name -like 'RAILWAY_*' -and $_.Value}).Count)) 'LOT_B_RAILWAY_ENV_FORBIDDEN'
 Step 'Preconditions' 'OK' 'node, package, worktree, aucune variable Railway'
 if($Rollback){
  Require ($BackupDir -and (Test-Path -LiteralPath (Join-Path $BackupDir 'backup.json'))) 'LOT_B_BACKUP_NOT_FOUND'
  $r=& $node $tool rollback --worktree $Worktree --pre $pre --backup $BackupDir
  Require ($LASTEXITCODE -eq 0) 'LOT_B_ROLLBACK_FAILED'
  Step 'Rollback' 'OK' $r
  $bilan.verdict='ROLLED_BACK'
  exit 0
 }
 # 2. integrite du package (empreintes)
 $bad=@()
 foreach($line in (Get-Content -LiteralPath $manifest)){
  if(!$line.Trim()){continue}
  $h=$line.Substring(0,64);$rel=$line.Substring(66).Trim('*',' ')
  $f=Join-Path $PSScriptRoot $rel
  if(!(Test-Path -LiteralPath $f)){$bad+=('MISSING:'+$rel);continue}
  if((Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash.ToLowerInvariant() -cne $h){$bad+=('DRIFT:'+$rel)}
 }
 Require ($bad.Count -eq 0) ('LOT_B_PACKAGE_HASH_'+($bad[0]))
 Step 'Empreintes du package' 'OK' 'manifest.sha256 conforme'
 # 3. refus de derive des sources (aucune ecriture si derive)
 $plan=& $node $tool plan --worktree $Worktree --payload $payload --pre $pre
 $code=$LASTEXITCODE
 if($code -eq 2){Step 'Derive des sources' 'BLOCKED' $plan;$bilan.verdict='BLOCKED_SOURCE_DRIFT';throw 'LOT_B_SOURCE_DRIFT_REFUSED'}
 Require ($code -eq 0) 'LOT_B_PLAN_FAILED'
 Step 'Plan' 'OK' $plan
 # 4. sauvegarde + application idempotente (rollback automatique si empreinte post differente)
 $bk=Join-Path $ExportRoot ('LotB-'+$ts+'\backup')
 $res=& $node $tool apply --worktree $Worktree --payload $payload --pre $pre --backup $bk
 Require ($LASTEXITCODE -eq 0) 'LOT_B_APPLY_FAILED'
 Step 'Application' 'OK' $res
 # 5. controles cibles (aucun runtime, aucun reseau, aucune ecriture PG) : on ne rejoue pas les 188 acquis
 Push-Location $Worktree
 try{
  $tests=@(Get-ChildItem -LiteralPath (Join-Path $Worktree 'tests\recette') -Filter 'orch-*.test.js' | ForEach-Object {$_.FullName})
  Require ($tests.Count -gt 0) 'LOT_B_TESTS_MISSING'
  $out=& $node --test @tests 2>&1
  $tcode=$LASTEXITCODE
  $sum=($out | Select-String -Pattern '^# (tests|pass|fail) ' | ForEach-Object {$_.Line}) -join ' '
  if($tcode -eq 0){Step 'Tests cibles Node' 'PASS' $sum}else{Step 'Tests cibles Node' 'FAIL' $sum;$bilan.verdict='FAIL_TESTS'}
  $orch=Join-Path $Worktree 'scripts\recette\local\orchestrator\orch-cli.cjs'
  $t=& $node $orch targets;if($LASTEXITCODE -eq 0){Step 'Registre de cibles M06/P16' 'PASS' (($t|Select-Object -Last 1))}else{Step 'Registre de cibles M06/P16' 'FAIL' ($t -join ' | ')}
  $mx=& $node $orch matrix --out (Join-Path $ExportRoot ('LotB-'+$ts));if($LASTEXITCODE -eq 0){Step 'Matrice des recettes' 'PASS' 'RECIPE_MATRIX.json/.md ecrits dans l export'}else{Step 'Matrice des recettes' 'FAIL' 'orphelins'}
  $rp=& $node $orch report --cache 'D:\Komerce\Recette\cache' --out (Join-Path $ExportRoot ('LotB-'+$ts));Step 'Bilan consolide (lecture seule)' 'RESERVE' (($rp|Select-Object -First 3) -join ' | ')
 }finally{Pop-Location}
 if($bilan.verdict -eq 'NOT_RUN'){$bilan.verdict='APPLIED_TESTS_GREEN_NO_RUNTIME_PASS'}
 Write-Host 'Aucun PASS metier runtime n est revendique. Suite : komerce.ps1 p16 -Target P16 -Mode readback (voir README).' -ForegroundColor Yellow
}catch{
 $m=$_.Exception.Message;if($m -notmatch '^LOT_B_[A-Z0-9_]+'){$m='LOT_B_LAUNCHER_FAILED'}
 Step 'Arret' 'BLOCKED' $m
 if($bilan.verdict -eq 'NOT_RUN'){$bilan.verdict='BLOCKED'}
}finally{
 try{$d=Join-Path $ExportRoot ('LotB-'+$ts);New-Item -ItemType Directory -Force -Path $d|Out-Null;($bilan|ConvertTo-Json -Depth 5)|Set-Content -LiteralPath (Join-Path $d 'bilan.json') -Encoding UTF8}catch{}
 Write-Host ('BILAN '+$bilan.verdict) -ForegroundColor Cyan
}
if($bilan.verdict -like 'BLOCKED*' -or $bilan.verdict -like 'FAIL*'){exit 1}
