[CmdletBinding()]
param(
 [string]$Worktree='D:\Komerce\Promotion-V44',
 [string]$ExportRoot='D:\Komerce\Exports',
 [switch]$Rollback,
 [string]$BackupDir='',
 [switch]$ReadOnlyOnly,
 [switch]$InstallSupervisor
)
$ErrorActionPreference='Stop'
$node='D:\Komerce\Recette\runtime\node.exe'
$tool=Join-Path $PSScriptRoot 'tools\package-apply.cjs'
$payload=Join-Path $PSScriptRoot 'payload'
$pre=Join-Path $PSScriptRoot 'pre-hashes.json'
$manifest=Join-Path $PSScriptRoot 'manifest.sha256'
$ts=Get-Date -Format 'yyyyMMdd-HHmmss'
$bilan=[ordered]@{lot='V44-LOT-B23';at=$ts;worktree=$Worktree;steps=@();verdict='NOT_RUN'}
$names=@{0='CERTIFIE';1='ERREUR_RUNNER';10='RUNNER_OK_NOT_PROVEN';20='FAIL';30='BLOCKED'}
function Step($name,$state,$detail){$script:bilan.steps+=[ordered]@{step=$name;state=$state;detail=$detail};$c=if($state -in @('OK','ACQUIS','PASS')){'Green'}elseif($state -in @('RESERVE','NOT_PROVEN')){'Yellow'}else{'Red'};Write-Host ('['+$state+'] '+$name+' - '+$detail) -ForegroundColor $c}
function Require($ok,[string]$code){if(!$ok){throw $code}}
# journal visible (Out-Host) et une seule valeur de retour : le code numerique (aucune sortie de pipeline ne s'ajoute a la valeur)
function Komerce([string[]]$a){
 $null=& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Worktree 'scripts\recette\local\komerce.ps1') @a 2>&1 | Out-Host
 [int]$code=$LASTEXITCODE
 return [int]$code
}
try{
 # 1. preconditions
 Require (Test-Path -LiteralPath $node) 'LOT_B23_NODE_MISSING'
 Require ((Test-Path -LiteralPath $tool) -and (Test-Path -LiteralPath $payload) -and (Test-Path -LiteralPath $pre) -and (Test-Path -LiteralPath $manifest)) 'LOT_B23_PACKAGE_INCOMPLETE'
 Require (Test-Path -LiteralPath (Join-Path $Worktree '.git')) 'LOT_B23_WORKTREE_NOT_GIT'
 Require (!(@(Get-ChildItem Env: | Where-Object {$_.Name -like 'RAILWAY_*' -and $_.Value}).Count)) 'LOT_B23_RAILWAY_ENV_FORBIDDEN'
 Step 'Preconditions' 'OK' 'node, package, worktree, aucune variable Railway'
 if($Rollback){
  Require ($BackupDir -and (Test-Path -LiteralPath (Join-Path $BackupDir 'backup.json'))) 'LOT_B23_BACKUP_NOT_FOUND'
  $r=& $node $tool rollback --worktree $Worktree --pre $pre --backup $BackupDir
  Require ($LASTEXITCODE -eq 0) 'LOT_B23_ROLLBACK_FAILED'
  Step 'Rollback' 'OK' $r;$bilan.verdict='ROLLED_BACK';exit 0
 }
 # 2. integrite du package
 $bad=@()
 foreach($line in (Get-Content -LiteralPath $manifest)){
  if(!$line.Trim()){continue}
  $h=$line.Substring(0,64);$rel=$line.Substring(66).Trim('*',' ')
  $f=Join-Path $PSScriptRoot $rel
  if(!(Test-Path -LiteralPath $f)){$bad+=('MISSING:'+$rel);continue}
  if((Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash.ToLowerInvariant() -cne $h){$bad+=('DRIFT:'+$rel)}
 }
 Require ($bad.Count -eq 0) ('LOT_B23_PACKAGE_HASH_'+($bad[0]))
 Step 'Empreintes du package' 'OK' 'manifest.sha256 conforme'
 # 3. refus de derive (compatible avec les 25 fichiers du lot B installes), sauvegarde, application idempotente
 $plan=& $node $tool plan --worktree $Worktree --payload $payload --pre $pre
 if($LASTEXITCODE -eq 2){Step 'Derive des sources' 'BLOCKED' $plan;$bilan.verdict='BLOCKED_SOURCE_DRIFT';throw 'LOT_B23_SOURCE_DRIFT_REFUSED'}
 Require ($LASTEXITCODE -eq 0) 'LOT_B23_PLAN_FAILED'
 Step 'Plan' 'OK' $plan
 $bk=Join-Path $ExportRoot ('LotB23-'+$ts+'\backup')
 $res=& $node $tool apply --worktree $Worktree --payload $payload --pre $pre --backup $bk
 Require ($LASTEXITCODE -eq 0) 'LOT_B23_APPLY_FAILED'
 Step ('Application (sauvegarde '+$bk+')') 'OK' $res
 # 4. controles cibles Node (les 188 P17 et les 70 acquis P16 ne sont pas rejoues)
 Push-Location $Worktree
 try{
  $tests=@(Get-ChildItem -LiteralPath (Join-Path $Worktree 'tests\recette') -Filter 'orch-*.test.js' | ForEach-Object {$_.FullName})
  Require ($tests.Count -gt 0) 'LOT_B23_TESTS_MISSING'
  $out=& $node --test @tests 2>&1;$tcode=$LASTEXITCODE
  $sum=($out | Select-String -Pattern '^# (tests|pass|fail) ' | ForEach-Object {$_.Line}) -join ' '
  if($tcode -ne 0){Step 'Tests cibles Node' 'FAIL' $sum;$bilan.verdict='FAIL_TESTS';throw 'LOT_B23_TESTS_FAILED'}
  Step 'Tests cibles Node' 'PASS' $sum
  $orch=Join-Path $Worktree 'scripts\recette\local\orchestrator\orch-cli.cjs'
  # 5. lecture seule d'abord (aucune ecriture, aucun geste Chromium metier)
  $t=& $node $orch targets;if($LASTEXITCODE -ne 0){Step 'Registre de cibles M06/P16' 'FAIL' ($t -join ' | ');throw 'LOT_B23_TARGETS_FAILED'};Step 'Registre de cibles M06/P16' 'PASS' ($t|Select-Object -Last 1)
  $fm=& $node $orch families --cache 'D:\Komerce\Recette\cache';if($LASTEXITCODE -ne 0){Step '24 familles de recettes' 'FAIL' ($fm|Select-Object -Last 1);throw 'LOT_B23_FAMILIES_FAILED'};Step '24 familles de recettes' 'PASS' ($fm|Select-Object -Last 1)
  $c=Komerce @('p16','-Target','P16','-Mode','readback','-Market','all','-Scope','all')
  if($c -in @(0,10)){Step 'Readback P16 (relecture sans ecriture)' $(if($c -eq 0){'PASS'}else{'NOT_PROVEN'}) ('code '+$c+' '+$names[[int]$c])}else{Step 'Readback P16 (relecture sans ecriture)' 'BLOCKED' ('code '+$c+' '+$names[[int]$c]);$bilan.verdict='BLOCKED_READBACK';throw 'LOT_B23_READBACK_STOPPED'}
  if($InstallSupervisor){& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Worktree 'scripts\recette\local\p16\Install-P16-Supervisor.ps1') -Action Install;Step 'Superviseur P16' $(if($LASTEXITCODE -eq 0){'OK'}else{'RESERVE'}) 'tache planifiee ; qualification : -Action Status apres nouvelle session'}
  if($ReadOnlyOnly){Step 'Etapes metier P16' 'NOT_EXECUTED' '-ReadOnlyOnly';$bilan.verdict='READONLY_DONE'}
  else{
   # 6. reprise ciblee P16.4 a P16.7 (modes resume : les checkpoints acquis P16.2/P16.3 ne sont pas rejoues)
   $c=Komerce @('p16','-Target','P16','-Mode','resume','-Market','GROUPE,CM,CG','-Scope','P16.2')
   Step 'P16.2 Groupe (admin) / CM / CG (responsable marche) : gestes restants, acquis non rejoues' $(if($c -eq 0){'PASS'}elseif($c -eq 10){'NOT_PROVEN'}else{'BLOCKED'}) ('code '+$c+' '+$names[[int]$c])
   if($c -notin @(0,10)){$bilan.verdict='BLOCKED_BUSINESS_STEPS';throw 'LOT_B23_P162_STOPPED'}
   $c=Komerce @('p16','-Target','P16','-Mode','resume','-Market','all','-Scope','P16.4,P16.5,P16.6,P16.7','-PinRuntime')
   Step 'P16.4 a P16.7 : reprise ciblee (Chromium V44 natif, profil par menu)' $(if($c -eq 0){'PASS'}elseif($c -eq 10){'NOT_PROVEN'}else{'BLOCKED'}) ('code '+$c+' '+$names[[int]$c])
   if($c -notin @(0,10)){$bilan.verdict='BLOCKED_BUSINESS_STEPS';throw 'LOT_B23_P164_P167_STOPPED'}
   $c=Komerce @('p16','-Target','P16','-Mode','readback','-Market','all','-Scope','all')
   Step 'Relecture finale P16' $(if($c -eq 0){'PASS'}elseif($c -eq 10){'NOT_PROVEN'}else{'BLOCKED'}) ('code '+$c+' '+$names[[int]$c])
  }
  $mx=& $node $orch matrix --out (Join-Path $ExportRoot ('LotB23-'+$ts)) --cache 'D:\Komerce\Recette\cache';Step 'Matrice des recettes (statuts verifiables)' $(if($LASTEXITCODE -eq 0){'PASS'}else{'FAIL'}) 'RECIPE_MATRIX.json/.md dans l export'
  $rp=& $node $orch report --cache 'D:\Komerce\Recette\cache' --out (Join-Path $ExportRoot ('LotB23-'+$ts));Step 'Bilan consolide multi-executions' 'RESERVE' (($rp|Select-Object -First 4) -join ' | ')
 }finally{Pop-Location}
 if($bilan.verdict -eq 'NOT_RUN'){$bilan.verdict='APPLIED_RUN_NOT_CERTIFIED_SEE_BILAN'}
 Write-Host 'Aucun PASS metier n est revendique au-dela des lignes ci-dessus ; le verdict P16 reste NOT_PROVEN tant que les reserves ne sont pas closes (komerce.ps1 reserves).' -ForegroundColor Yellow
}catch{
 $m=$_.Exception.Message;if($m -notmatch '^LOT_B23_[A-Z0-9_]+'){$m='LOT_B23_LAUNCHER_FAILED'}
 Step 'Arret' 'BLOCKED' $m
 if($bilan.verdict -eq 'NOT_RUN'){$bilan.verdict='BLOCKED'}
}finally{
 try{$d=Join-Path $ExportRoot ('LotB23-'+$ts);New-Item -ItemType Directory -Force -Path $d|Out-Null;($bilan|ConvertTo-Json -Depth 5)|Set-Content -LiteralPath (Join-Path $d 'bilan.json') -Encoding UTF8}catch{}
 Write-Host ('BILAN '+$bilan.verdict) -ForegroundColor Cyan
}
if($bilan.verdict -like 'BLOCKED*' -or $bilan.verdict -like 'FAIL*'){exit 1}
