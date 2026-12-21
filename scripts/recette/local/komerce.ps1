[CmdletBinding()]
param(
 [Parameter(Mandatory=$true,Position=0)][ValidateSet('plan','status','diagnose','prepare','test','resume','retest','inspect-pickup','batch','preflight','coverage','audit-v44','audit-guide','targets','p16','report','evidence','reserves','matrix','families','eco-final','v44-final','m06-p16','readback')][string]$Command,
 [Parameter(Position=1)][string]$Scenario,
 [string]$ExpectedSha,
 [string]$ExpectedFingerprint,
 [string]$ExpectedRunnerSha,
 [switch]$Visible,
 [switch]$MockOnly,
 [switch]$HubOnly,
 [switch]$LinkCensus,
 [switch]$KmDesktop,
 [ValidateRange(0,2000)][int]$SlowMo=350,
 [ValidateRange(600,15000)][int]$ScreenPause=1800,
 [ValidateSet('','M06','P16')][string]$Target='',
 [ValidateSet('','resume','readback','replay','new')][string]$Mode='',
 [ValidatePattern('^$|^all$|^(GROUPE|KM|CM|CG)(,(GROUPE|KM|CM|CG))*$')][string]$Market='',
 [switch]$PinRuntime,
 [switch]$AllowCanonical,
 [switch]$AuthorizeEcoWrite,
 [switch]$AuthorizeLocWrite,
 [switch]$LocAuto,
 [switch]$AuthorizeM06Write,
 [switch]$Interactive,
 [switch]$Guided,
 [switch]$XrOnly,
 [switch]$InstallOnly,
 [switch]$ErgoReview,
 [switch]$EcoOpenProof,
 [ValidatePattern('^(XR)?$')][string]$EcoOpenMarket='XR',
 [ValidatePattern('^$|^[a-z-]+=[^,=\s]+@[^,=\s]+(,[a-z-]+=[^,=\s]+@[^,=\s]+)*$')][string]$ErgoProfiles='',
 [ValidatePattern('^$|^[a-z-]+(,[a-z-]+)*$')][string]$ErgoReplay='',
 [ValidatePattern('^$|^[ABCD](,[ABCD])*$')][string]$Blocks='',
 [ValidateSet('A','C','D')][string]$GuidedScenario='A',
 [ValidatePattern('^$|^(KM|CM|CG)(,(KM|CM|CG))*$')][string]$AuthorizeMarkets='',
 [ValidatePattern('^$|^(KM|CM|CG)(,(KM|CM|CG))*$')][string]$AuthorizeOwnersFor='',
 [ValidatePattern('^$|^[a-f0-9]{40}$')][string]$CandidateSha='',
 [string]$EcoPolicyFile='',
 [ValidateSet('','STR')][string]$FallbackCenter='',
 [string]$HistoryReport='',
 [string]$Recipe='',
 [string]$Profile='',
 [string]$Scope='all',
 [string]$Only='',
 [switch]$StepByStep,
 [string]$AcceptInstance='',
 [ValidateRange(0,120)][int]$Pause=0,
 [ValidateRange(0,50)][int]$ReplaySeq=0,
 [string]$Out=''
)
$ErrorActionPreference='Stop'
if($Guided){if($Market -cne 'KM'){Write-Host '[ROUGE] LOCAL_GUIDED_KM_ONLY' -ForegroundColor Red;exit 1};$Interactive=[switch]::new($true);$AuthorizeEcoWrite=[switch]::new($true)}
$root='D:\Komerce\Recette'
$node=Join-Path $root 'runtime\node.exe'
$chrome=Join-Path $root 'chromium\chromium-1194\chrome-win\chrome.exe'
$cli=Join-Path $PSScriptRoot 'recipe-cli.js'
$runnerGuard=Join-Path $PSScriptRoot 'runner-network-guard.cjs'
$cache=Join-Path $root 'cache'
$serviceHome=Join-Path $env:LOCALAPPDATA 'Komerce\Recette\service'
$serverGuard=Join-Path $cache 'v44-local\network-guard.cjs'
$vault=Join-Path $env:LOCALAPPDATA 'Komerce\Recette\coffre\postgres.xml'
function Require($ok,[string]$code){if(!$ok){throw $code}}
$lock=$null;$cred=$null;$proc=$null;$psi=$null
try{
 foreach($p in @($node,$cli,$runnerGuard)){Require (Test-Path -LiteralPath $p) 'LOCAL_RUNNER_FILE_MISSING'}
 $orch=Join-Path $PSScriptRoot 'orchestrator\orch-cli.cjs'
 Require (Test-Path -LiteralPath $orch) 'LOCAL_RUNNER_FILE_MISSING'
 # B1/B2 : un seul point entree ; les adaptateurs historiques restent lies a M06, aucun croisement
 if($Target -ceq 'P16' -and $Command -notin @('p16','status','resume','plan','targets','report','evidence','reserves','matrix','eco-final','v44-final','m06-p16','readback')){throw 'LOCAL_ADAPTER_M06_ONLY'}
 if($Command -ceq 'm06-p16' -and ($Target -cne 'P16' -or $Recipe -cne 'M06')){throw 'LOCAL_M06_P16_QUALIFICATION_REQUIRED'}
 if($Command -ceq 'p16' -and $Target -ceq 'M06'){throw 'LOCAL_P16_TARGET_REQUIRED'}
 if($Command -in @('targets','report','evidence','reserves','matrix','families','readback')){
  $oa=@($orch,$Command)
  if($Command -in @('report','evidence','readback')){$cacheDir=Join-Path $root 'cache';$oa+=@('--cache',$cacheDir);if($Command -ceq 'readback'){}elseif($Command -ceq 'report'){$oa+=@('--out',(Join-Path $cacheDir 'consolidated'))}else{if($Recipe){$oa+=@('--recipe',$Recipe)};if($Only){$oa+=@('--step',$Only)}}}
  if($Command -in @('matrix','families')){$oa+=@('--cache',(Join-Path $root 'cache'))}
  if($Command -ceq 'matrix' -and $Out){$oa+=@('--out',$Out)}
  & $node @oa
  exit $LASTEXITCODE
 }
 if($Command -ceq 'v44-final'){
  # --- commande unique : A = reprise ECO07-12 guidee ; B = LOC (obligations restantes) ; C = revue ERGO desktop 1440 des 10 postes (lecture seule, independante de A). Chaque bloc a son statut. ---
  Require ($ExpectedSha -cmatch '^[a-f0-9]{40}$') 'LOCAL_V44_FINAL_SHA_REQUIRED'
  Require ($Market -ceq 'KM') 'LOCAL_V44_FINAL_KM_ONLY'
  $sel=if($Blocks){@($Blocks.Split(','))}else{@('A','B','C')}
  $names=@{0='CERTIFIE';10='NOT_PROVEN';20='FAIL';30='BLOCKED'}
  $ro=($Mode -ceq 'readback')
  $st=[ordered]@{A='NON_DEMANDE';B='NON_DEMANDE';C='NON_DEMANDE';D='NON_DEMANDE'};$ec=@{A=0;B=0;C=0;D=0}
  $nm={param($c)if($names.ContainsKey([int]$c)){$names[[int]$c]}else{'ERREUR_'+$c}}
  if($sel -contains 'A' -and $ro){$st.A='NON_EXECUTE (-Mode readback : aucune installation ni ecriture)'}
  if($sel -contains 'A' -and -not $ro){
   Write-Host '=== BLOC A : reprise ECO07-12 guidee (installation du candidat + qualification ECO, acquis relus, jamais rejoues) ===' -ForegroundColor Cyan
   $tA0=Get-Date
   try{if($XrOnly){& $PSCommandPath eco-final -ExpectedSha $ExpectedSha -Market KM -Guided -InstallOnly}else{& $PSCommandPath eco-final -ExpectedSha $ExpectedSha -Market KM -Guided};$ec.A=$LASTEXITCODE;$st.A=(& $nm $ec.A)}catch{$ec.A=30;$st.A='BLOCKED ('+$_.Exception.Message+')'}
   # ECO.08/ECO.09 : preuve sur le marche FICTIF (XR) ; KM n'est jamais ouvert ni ferme. Le statut ECO08/09 de A provient de cette sequence.
   if($EcoOpenMarket -ceq 'XR'){
    Write-Host '=== BLOC A (suite) : eco-open-proof sur le marche fictif XR (ECO.08 approbation, ECO.09 ouverture) ===' -ForegroundColor Cyan
    $tA1=Get-Date
    # XR est independant de la certification KM : il tourne meme si KM a echoue sur une autre etape ; seules ses preconditions propres l arretent, explicitement.
    $xrPre=@()
    if(-not $EcoPolicyFile){$xrPre+='-EcoPolicyFile absent'}elseif(-not (Test-Path -LiteralPath $EcoPolicyFile)){$xrPre+=('-EcoPolicyFile introuvable : '+$EcoPolicyFile)}
    if(-not [Environment]::UserInteractive -or [Console]::IsInputRedirected){$xrPre+='console non interactive'}
    Write-Host ('[XR] etat KM (bloc A, indicatif, non bloquant) : '+$st.A) -ForegroundColor DarkGray
    try{
     if($xrPre.Count){throw ('PRECONDITION XR non satisfaite : '+($xrPre -join ' ; '))}
     & $PSCommandPath p16 -Target P16 -Mode resume -Scope P16.4-ECO -Market KM -CandidateSha $ExpectedSha -EcoOpenProof -EcoPolicyFile $EcoPolicyFile;$ecX=$LASTEXITCODE
     if($ecX -eq 1){Write-Host '[XR] le runner XR a echoue (voir [CAUSE]/[ROUGE] ci-dessus) : cause du wrapper, pas un verdict KM' -ForegroundColor Red}
     $dirs=@(Get-ChildItem -LiteralPath $cache -Directory -Filter 'p16-*' -ErrorAction SilentlyContinue|Where-Object{$_.Name -notlike 'p16-checkpoints-*' -and $_.LastWriteTime -ge $tA0}|Sort-Object LastWriteTime)
     $kmRep=($dirs|Where-Object{$_.LastWriteTime -lt $tA1}|Select-Object -Last 1);$xrRep=($dirs|Where-Object{$_.LastWriteTime -ge $tA1}|Select-Object -Last 1)
     if($xrRep){
      $kmJson=$(if($kmRep){Join-Path $kmRep.FullName 'report.json'}else{Join-Path $cache 'absent-km-report.json'})
      $cb=(& $node (Join-Path $PSScriptRoot 'p16\Eco-Open-Proof.cjs') combine $kmJson (Join-Path $xrRep.FullName 'report.json'))|ConvertFrom-Json
      $ecoA=[int]$cb.exit;if(@(20,30) -contains [int]$ec.A){$ecoA=[Math]::Max($ecoA,[int]$ec.A)}elseif(@(0,10) -notcontains [int]$ec.A){$ecoA=30}
      $ec.A=$ecoA;$st.A=(& $nm $ec.A)+' | ECO.08 (XR) : '+$cb.eco08+' | ECO.09 (XR) : '+$cb.eco09+' | ECO.10 (XR) : '+$cb.eco10+' | ECO.11 (XR) : '+$cb.eco11
     }else{$ec.A=[Math]::Max([int]$ec.A,10);$st.A=(& $nm $ec.A)+' | rapport XR introuvable (code sortie XR='+$ecX+') : ECO.08/09 NOT_PROVEN'}
    }catch{$ec.A=[Math]::Max([int]$ec.A,30);$st.A='BLOCKED (XR : '+$_.Exception.Message+')';Write-Host ('[CAUSE] XR : '+$_.Exception.GetType().FullName+' | '+$_.Exception.Message) -ForegroundColor Red}
   }
  }
  # B/C/D sans A : la cible P16 doit etre READY au niveau du candidat (verification/redemarrage natif idempotent, sans parcours ECO)
  if(-not ($sel -contains 'A') -and -not $ro -and (@('B','C','D')|Where-Object{$sel -contains $_}).Count){Write-Host '=== P16 : verification de la cible (installation idempotente, aucun parcours) ===' -ForegroundColor Cyan;& $PSCommandPath eco-final -ExpectedSha $ExpectedSha -Market KM -Guided -InstallOnly;if($LASTEXITCODE -ne 10){Write-Host ('[ROUGE] cible P16 non prete (code '+$LASTEXITCODE+')') -ForegroundColor Red}}
  if($sel -contains 'B'){
   # une ecriture LOC ne depend jamais d'un bloc A non certifie : sinon relecture PG seule (obligations LOC05/09/10/11/12 jugees sur la chaine correlee deja presente)
   $aCert=($st.A -clike 'CERTIFIE*')
   if(-not ($sel -contains 'A')){$cbL=(& $node (Join-Path $PSScriptRoot 'p16\Eco-Open-Proof.cjs') combine-latest $cache)|ConvertFrom-Json;$aCert=($cbL -and [int]$cbL.exit -eq 0 -and $cbL.kmFound -and $cbL.xrFound);Write-Host ('[B] statut A relu (derniers rapports KM + XR, sans rejeu) : '+$(if($aCert){'CERTIFIE'}else{'NON CERTIFIE (code '+$cbL.exit+')'})) -ForegroundColor DarkGray}
   $locWrite=($AuthorizeLocWrite -and $aCert)
   Write-Host ('=== BLOC B : LOC (obligations restantes LOC05/09/10/11/12) | '+$(if($locWrite){'gestes natifs autorises'}else{'LECTURE SEULE, aucune ecriture'+$(if($AuthorizeLocWrite){' : bloc A non certifie'}else{' : -AuthorizeLocWrite absent'})})) -ForegroundColor Cyan
   $t0=Get-Date
   try{
    $qb=@{Command='p16';Target='P16';Scope='P16.4-LOC';Market='KM';CandidateSha=$ExpectedSha;Mode=$(if($locWrite){'resume'}else{'readback'})}
    if($locWrite){$qb.AuthorizeLocWrite=$true;$qb.Interactive=$true;if($LocAuto){$qb.LocAuto=$true}}
    & $PSCommandPath @qb;$ec.B=$LASTEXITCODE;$st.B=(& $nm $ec.B)
    $rd=@(Get-ChildItem -LiteralPath $cache -Directory -Filter 'p16-*' -ErrorAction SilentlyContinue|Where-Object{$_.LastWriteTime -ge $t0}|Sort-Object LastWriteTime -Descending)
    if($rd.Count){$rp=Join-Path $rd[0].FullName 'report.json';if(Test-Path -LiteralPath $rp){
     $rows=@((Get-Content -LiteralPath $rp -Raw|ConvertFrom-Json).rows|Where-Object{$_.id -match '[.]KM[.]LOC[.](05|09|10|11|12)$'})
     foreach($r in $rows){Write-Host ('  '+$r.id+' : '+$r.state+$(if($r.reason){' ('+$r.reason+')'}))}
     $bad=@($rows|Where-Object{$_.state -notin @('PASS','ACQUIS')});$st.B=$st.B+' | LOC05/09/10/11/12 : '+($rows.Count-$bad.Count)+'/5 acquis'+$(if(!$locWrite){' (lecture seule)'})}}
   }catch{$ec.B=30;$st.B='BLOCKED ('+$_.Exception.Message+')'}
  }
  if($sel -contains 'C'){
   Write-Host '=== BLOC C : revue ERGO desktop 1440 des 10 postes (LECTURE SEULE, independante de A) ===' -ForegroundColor Cyan
   try{
    # le runtime P16 doit etre au niveau du candidat (lecture seule : manifeste + empreintes), sinon NOT_EXECUTED : jamais d'installation ici
    $repoC=(Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
    $tgC=(& $node $orch registry P16)|ConvertFrom-Json;$rtC=Join-Path $root $tgC.runtime
    $workC=Join-Path $cache ('v44-final-'+$ExpectedSha.Substring(0,9));New-Item -ItemType Directory -Force -Path $workC|Out-Null;$preC=Join-Path $workC 'pre.json'
    $priorC='8c0eedcada78d24b1d197a8f17e28d84c663431a,38b0a237cccf33b8bdf7f862f19994f82669e55e,b2b298c7d82a3b9404cab72e900421bc81ff8ff1,5490d48f7ae7a07411e3cfb4aca87cc7022c57eb,2d89547697dd8fbdc280c4dcf81a69fc8e827bde,240e5160f3b52543864a80d2fd2d617fb7b24d29,dda8722348297a255df70b60f4a67f659bac3548,3758401bc778720491537e58de3cd0cc7d393151,c52600e894b3d8fd3cd344f818d06e809d30defe,08330010641c52b2731271e55969e8d01e395e74,a63ef1f5646cdbc4e77fab23daf23e028d74960d,7cc7e1974e95c876605a269151f59778f4633979,9b3758d5b013937376c17ec209666e921e0cb014,0a89a26053176aea17e8adf8579b0f49bb9ece26,1c107963f08cc71194be1fe494d4ec4287ce18e8,a2eb72fd5e5ae6bdd1727e5e0e4d56587f5f09c0,c153b4f9b5ae4e406dedf0b53b2f7207904cfc1f,ea2e41836bc8b3b2ec8d9d349ca62a4316511d4b,c361437525de4bebf0eadb92eac07cb672712d23,d1f99d590db2ba06a93b8aa19c8b104fd7e43428,df0c65e00108f837e85cb0366962d38783248d34,092e82d5bc767e4941f8bc72d8dc296212e24f0d,8ec48f85d6018e3d13fd1503fc5bdb9042d3f678,477a12afed4f7c2f3dc3d20b75eb03c59cbf4c4f,3472c3dd2628d9927f7ef3f8e8915720525a1eb2,c39638990be667d601036fec65587d2f78311983,710bef4dc81fe01b42591678c15cd76c9081453d,9ae289683ab2f9f4214b95897e99966a2684e169,8844eee0e18d05c9298cb85624fc001c4bc79a91,37fb3323dda9a06a657324a996158fa35e8561a2,58febf2bdb4b1e4fbe2045d9e4f174d948a76e10,927dd7a0c7acf4afc0aa0bfdcebffe30b634254c,8daca0e1fa154f15f6b5f7a3f28ad4d3555282e3,417995101980786d51b59379bf18a6ac65226a02,ad306cc07c259dae73e336bf936d97f55ce72f6c,f8f1e5696a622d1f842a5699b7660cc51290f576,ca78629d359fc3a2a7fe36d70f51acca7a9795c3,114e3facc1f8d966a5c1d2f0fe77dede291fd896,8300d30eab6865729c4957792fd781d6f0f45053,322b0665dc36d0a41ceb5e228728794181cd95c2'
    $mC=(& $node $orch candidate-manifest --repo $repoC --base '0ade01eafbffe33576cb7bce5210c47f5756f202' --sha $ExpectedSha --prior $priorC --out $preC)|ConvertFrom-Json
    $plC=if($LASTEXITCODE -eq 0 -and -not $mC.error){(& $node (Join-Path $PSScriptRoot 'orchestrator\package-apply.cjs') plan --pre $preC --worktree $rtC --payload $repoC)|ConvertFrom-Json}else{$null}
    if(!$plC -or $LASTEXITCODE -ne 0 -or $plC.toApply -ne 0 -or @($plC.drift).Count -gt 0){$ec.C=10;$st.C='NOT_EXECUTED (P16_RUNTIME_NOT_CANDIDATE : installer le candidat par le bloc A)'}
    else{& $PSCommandPath p16 -Target P16 -Mode readback -ErgoReview -Market KM -CandidateSha $ExpectedSha -ErgoProfiles $ErgoProfiles -ErgoReplay $ErgoReplay;$ec.C=$LASTEXITCODE;$st.C=(& $nm $ec.C)}
   }catch{$ec.C=30;$st.C='BLOCKED ('+$_.Exception.Message+')'}
  }
  if($sel -contains 'D'){
   # bloc D : parcours M06 rejoues sur la cible P16 (qualification explicite), independant de A, B et C ; -Mode readback = lecture seule
   Write-Host ('=== BLOC D : M06 rejoue sur P16 (HTTP 3918 / komerce_p16_test ; base M06 historique intacte) | '+$(if($ro -or -not $AuthorizeM06Write){'LECTURE SEULE'}else{'gestes natifs autorises'})) -ForegroundColor Cyan
   try{
    $dq=@{Command='m06-p16';Target='P16';Recipe='M06';ExpectedSha=$ExpectedSha;Market='KM';Mode=$(if($ro -or -not $AuthorizeM06Write){'readback'}elseif($Mode){$Mode}else{'resume'})}
    if(-not $ro -and $AuthorizeM06Write){$dq.AuthorizeM06Write=$true}
    & $PSCommandPath @dq;$ec.D=$LASTEXITCODE;$st.D=(& $nm $ec.D)
   }catch{$ec.D=30;$st.D='BLOCKED ('+$_.Exception.Message+')'}
  }
  Write-Host ''
  Write-Host '=== v44-final : statuts par bloc ===' -ForegroundColor Cyan
  foreach($k in 'A','B','C','D'){Write-Host ('  '+$k+' : '+$st[$k])}
  $worst=0;foreach($k in 'A','B','C','D'){if($sel -contains $k -and [int]$ec[$k] -gt $worst){$worst=[int]$ec[$k]}}
  exit $worst
 }

 if($Command -ceq 'm06-p16'){
  # --- M06 rejoue sur P16 : qualification EXPLICITE (-Target P16 -Recipe M06), adaptateurs M06 inchanges retargetes en memoire depuis le registre ; la base M06 historique n'est ni lue pour ecrire ni ecrite ---
  Require ($Target -ceq 'P16' -and $Recipe -ceq 'M06') 'LOCAL_M06_P16_QUALIFICATION_REQUIRED'
  Require ($ExpectedSha -cmatch '^[a-f0-9]{40}$') 'LOCAL_M06_P16_SHA_REQUIRED'
  $mm=if($Mode){$Mode}else{'readback'};$write=($mm -cne 'readback')
  Require (!$write -or $AuthorizeM06Write) 'LOCAL_M06_P16_WRITE_NOT_AUTHORIZED'
  Require (!$write -or ([Environment]::UserInteractive -and -not [Console]::IsInputRedirected)) 'LOCAL_M06_P16_INTERACTIVE_REQUIRES_CONSOLE'
  $tg=(& $node $orch registry P16)|ConvertFrom-Json;$mg=(& $node $orch registry M06)|ConvertFrom-Json
  Require ($tg.port -ne $mg.port -and $tg.database -cne $mg.database -and $tg.fingerprint -cne $mg.fingerprint) 'LOCAL_P16_TARGET_IS_M06'
  $p16dir=Join-Path $PSScriptRoot 'p16';$p16rt=Join-Path $root $tg.runtime
  $mGuard=Join-Path $p16dir 'M06-P16-Guard.cjs';$mRun=Join-Path $p16dir 'M06-P16-Run.cjs'
  foreach($f in @($chrome,$vault,$mGuard,$mRun,(Join-Path $p16rt 'node_modules\pg\package.json'),(Join-Path $p16rt 'node_modules\playwright\package.json'))){Require (Test-Path -LiteralPath $f) 'LOCAL_M06_P16_DEPENDENCY_MISSING'}
  Require (!(Test-Path -LiteralPath (Join-Path $p16rt '.env'))) 'LOCAL_P16_RUNTIME_ENV_FILE_PRESENT'
  $ls=@(Get-NetTCPConnection -LocalPort $tg.port -State Listen -ErrorAction SilentlyContinue)
  Require ($ls.Count -gt 0 -and @($ls|Where-Object{$_.LocalAddress -ne '127.0.0.1'}).Count -eq 0) 'LOCAL_P16_LISTENER_MISMATCH'
  $vv=Invoke-RestMethod ('http://127.0.0.1:'+$tg.port+'/health/version') -TimeoutSec 5
  # le runtime P16 reste epingle (/health/version = sha du registre) ; "est-il le candidat" se prouve comme aux blocs A et C : manifeste candidat + plan package-apply (empreintes des fichiers installes : rien a appliquer, aucune derive)
  Require ($vv.commit -ceq $tg.sha) 'LOCAL_M06_P16_RUNTIME_SUPERVISOR_COMMIT_MISMATCH'
  $repoD=(Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path;$workD=Join-Path $cache ('v44-final-'+$ExpectedSha.Substring(0,9));New-Item -ItemType Directory -Force -Path $workD|Out-Null;$preD=Join-Path $workD 'pre-d.json'
  $priorD=([regex]::Match((Get-Content -LiteralPath $PSCommandPath -Raw),'priorSha=''([a-f0-9,]+)''')).Groups[1].Value
  $mD=(& $node $orch candidate-manifest --repo $repoD --base '0ade01eafbffe33576cb7bce5210c47f5756f202' --sha $ExpectedSha --prior $priorD --out $preD)|ConvertFrom-Json
  Require ($LASTEXITCODE -eq 0 -and -not $mD.error) 'LOCAL_M06_P16_MANIFEST_REFUSED'
  $plD=(& $node (Join-Path $PSScriptRoot 'orchestrator\package-apply.cjs') plan --pre $preD --worktree $p16rt --payload $repoD)|ConvertFrom-Json
  Require ($LASTEXITCODE -eq 0 -and $plD -and $plD.toApply -eq 0 -and @($plD.drift).Count -eq 0) 'LOCAL_M06_P16_RUNTIME_NOT_CANDIDATE'
  $subCache=Join-Path $cache ('m06-on-p16-'+$tg.fingerprint);New-Item -ItemType Directory -Force -Path $subCache|Out-Null
  # journal M06-sur-P16 lie a l'instance P16 (stable entre candidats) ; reprise sans journal => premiere campagne (prepare+test)
  if($mm -ceq 'resume' -and -not @(Get-ChildItem -LiteralPath $subCache -Recurse -File -Filter '*.json' -ErrorAction SilentlyContinue).Count){$mm='new';Write-Host '[M06 sur P16] aucun journal : premiere campagne (prepare + test)' -ForegroundColor Yellow}
  $m06j=Join-Path $cache ($mg.journalPrefix+$mg.fingerprint)
  function Digest06m{if(Test-Path -LiteralPath $m06j){((Get-ChildItem -LiteralPath $m06j -File -Filter '*.json'|Sort-Object Name|ForEach-Object{$_.Name+':'+(Get-FileHash -LiteralPath $_.FullName).Hash}) -join ';')}else{'ABSENT'}}
  $before06=Digest06m
  $cred=Import-Clixml -LiteralPath $vault;Require ($cred -is [PSCredential] -and $cred.UserName -ceq 'postgres') 'LOCAL_VAULT_INVALID'
  $entries=@(Get-ChildItem -LiteralPath (Split-Path $vault) -Filter '*.xml'|ForEach-Object {$a=Import-Clixml -LiteralPath $_.FullName;if($a -is [PSCredential]){$a}})
  $names=@{client='g6-e2e-60bc319d@komerce.test';relay='e2emt4sbc7iea41-collect-9249@komerce.test';admin='admin@komerce.km';hub='e2e.chromium.hub@recette.komerce.invalid';director='e2e-hub-director@komerce.test';forwarder='e2e-agent-transitaire@komerce.test'}
  $accounts=@{}
  if($write){foreach($key in $names.Keys){$mA=@($entries|Where-Object {$_.UserName -ceq $names[$key]});Require ($mA.Count -eq 1) ('LOCAL_ACCOUNT_MISSING_'+$key.ToUpperInvariant());$accounts[$key]=@{email=$mA[0].UserName;password=$mA[0].GetNetworkCredential().Password}}}
  $seq=switch($mm){'readback'{@('readback')}'resume'{@('resume')}'new'{@('prepare','test')}'replay'{@('retest')}}
  $exitM=0
  foreach($c in $seq){
   $psi=New-Object Diagnostics.ProcessStartInfo;$psi.FileName=$node;$psi.UseShellExecute=$false;$psi.EnvironmentVariables.Clear()
   foreach($n in @('SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','COMSPEC','PATHEXT','SystemDrive','USERNAME','HOMEDRIVE','HOMEPATH','ProgramData')){$x=[Environment]::GetEnvironmentVariable($n);if($x){$psi.EnvironmentVariables[$n]=$x}}
   $psi.EnvironmentVariables['PATH']=(Split-Path $node)+';'+$env:SystemRoot+'\System32;'+$env:SystemRoot
   $psi.EnvironmentVariables['NODE_ENV']='test';$psi.EnvironmentVariables['KOMERCE_ENV']='test';$psi.EnvironmentVariables['NO_PROXY']='*'
   $psi.EnvironmentVariables['NODE_PATH']=Join-Path $p16rt 'node_modules'
   $psi.EnvironmentVariables['KOMERCE_RECIPE_RUNTIME']=$p16rt
   $psi.EnvironmentVariables['KOMERCE_RECIPE_SHA']=$ExpectedSha
   $psi.EnvironmentVariables['KOMERCE_RECIPE_RUNTIME_SHA']=$tg.sha
   $psi.EnvironmentVariables['KOMERCE_RECIPE_DB_FINGERPRINT']=$tg.fingerprint
   $psi.EnvironmentVariables['KOMERCE_RECIPE_PG_PASSWORD']=$cred.GetNetworkCredential().Password
   $psi.EnvironmentVariables['KOMERCE_RECIPE_CACHE']=$subCache
   $psi.EnvironmentVariables['KOMERCE_RECIPE_CHROME']=$chrome
   $psi.EnvironmentVariables['KOMERCE_M06_P16_COMMAND']='m06-p16';$psi.EnvironmentVariables['KOMERCE_M06_P16_TARGET']='P16';$psi.EnvironmentVariables['KOMERCE_M06_P16_RECIPE']='M06'
   if($write -and $c -cne 'prepare'){$psi.EnvironmentVariables['KOMERCE_RECIPE_ACCOUNTS']=ConvertTo-Json -Compress -Depth 4 -InputObject $accounts}
   if($c -ceq 'prepare'){
    $asset=Join-Path $PSScriptRoot 'fixtures\m06-product.svg';Require (Test-Path -LiteralPath $asset) 'LOCAL_FIXTURE_MEDIA_MISSING'
    $assetHash=(Get-FileHash -LiteralPath $asset -Algorithm SHA256).Hash.ToLowerInvariant()
    $admins=@($entries|Where-Object{$_.UserName -ieq 'admin@komerce.km'});Require ($admins.Count -eq 1) 'LOCAL_ADMIN_VAULT_MISMATCH'
    Invoke-Item -LiteralPath $asset
    $confirm=Read-Host 'Revue visuelle unique de l illustration SYNTHETIQUE (aucun texte visible) : tapez REVUE M06'
    Require ($confirm -ceq 'REVUE M06') 'LOCAL_VISUAL_REVIEW_CANCELLED'
    Require ((Get-FileHash -LiteralPath $asset -Algorithm SHA256).Hash.ToLowerInvariant() -ceq $assetHash) 'LOCAL_FIXTURE_MEDIA_CHANGED'
    $psi.EnvironmentVariables['KOMERCE_RECIPE_HUMAN_REVIEW']='M06-NONE';$psi.EnvironmentVariables['KOMERCE_RECIPE_REVIEWED_ASSET_SHA']=$assetHash
    $psi.EnvironmentVariables['KOMERCE_RECIPE_ADMIN_PASSWORD']=$admins[0].GetNetworkCredential().Password
   }
   $psi.WorkingDirectory=$p16dir
   $psi.Arguments='--require "'+$mGuard+'" "'+$mRun+'" '+$c
   Write-Host ('[M06 sur P16] '+$c+' | HTTP '+$tg.port+' / '+$tg.database+' | checkpoints '+$subCache+' | fixtures prefixees P16M06- | M06 historique exclu') -ForegroundColor Green
   $proc=[Diagnostics.Process]::Start($psi);$proc.WaitForExit();$exitM=$proc.ExitCode
   $psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_PG_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ADMIN_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ACCOUNTS')
   if($exitM -ne 0){break}
  }
  Require ((Digest06m) -ceq $before06) 'LOCAL_P16_M06_JOURNAL_CHANGED'
  Write-Host ('[RUNNER EXIT] '+$exitM)
  exit $exitM
 }
 if($Command -ceq 'eco-final'){
  # --- lanceur unique ECO final : candidat GitHub exact (deja checkout par la ligne de commande) -> prevalidation -> sauvegarde -> installation runtime P16 -> qualification ciblee/reprise. M06 exclu. ---
  Require ($ExpectedSha -cmatch '^[a-f0-9]{40}$') 'LOCAL_ECO_FINAL_SHA_REQUIRED'
  $repo=(Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
  # le candidat vit dans un worktree dedie, jamais dans l arbre de travail principal : les modifications locales non commitees du proprietaire ne sont ni lues, ni modifiees, ni ecrasees
  Require ($repo -ieq ('D:\Komerce\Promotion-V44-candidate\'+$ExpectedSha)) 'LOCAL_ECO_FINAL_REPO_PATH_UNEXPECTED'
  $baseSha='0ade01eafbffe33576cb7bce5210c47f5756f202'
  $head=(& git.exe -C $repo rev-parse HEAD);Require ($LASTEXITCODE -eq 0 -and $head -ceq $ExpectedSha) 'LOCAL_ECO_FINAL_HEAD_NOT_CANDIDATE'
  $dirty=@(& git.exe -C $repo status --porcelain --untracked-files=normal);Require ($LASTEXITCODE -eq 0 -and $dirty.Count -eq 0) 'LOCAL_ECO_FINAL_REPO_DIRTY'
  & git.exe -C $repo cat-file -e ($baseSha+'^{commit}') 2>$null;Require ($LASTEXITCODE -eq 0) 'LOCAL_ECO_FINAL_BASE_MISSING'
  $tg=(& $node $orch registry P16)|ConvertFrom-Json;$mg=(& $node $orch registry M06)|ConvertFrom-Json
  Require ($tg.port -ne $mg.port -and $tg.database -cne $mg.database) 'LOCAL_P16_TARGET_IS_M06'
  $rt=Join-Path $root $tg.runtime;Require (Test-Path -LiteralPath (Join-Path $rt 'server.js')) 'LOCAL_ECO_FINAL_RUNTIME_MISSING'
  Require ($null -ne (Get-ScheduledTask -TaskName $tg.service -ErrorAction SilentlyContinue)) 'LOCAL_ECO_FINAL_SUPERVISOR_REQUIRED'
  $work=Join-Path $cache ('eco-final-'+$ExpectedSha.Substring(0,9));New-Item -ItemType Directory -Force -Path $work|Out-Null
  $pre=Join-Path $work 'pre.json';$pa=Join-Path $PSScriptRoot 'orchestrator\package-apply.cjs'
  # 1. prevalidation : manifeste git base..candidat, syntaxe JS, derive du runtime (refus sans ecriture)
  # candidats precedents deja installes (8844eee, 37fb3323, 58febf2) : etat de depart legitime, la derive reste refusee
  $priorSha='4c3f24148e904993526cd36708719a372d7393bd,f250f0926456caa6d6a0aa096766e0742a6a092a,3cbc3dc8980f3f1ad0fae5692aaab5667b07e55c,8c0eedcada78d24b1d197a8f17e28d84c663431a,38b0a237cccf33b8bdf7f862f19994f82669e55e,b2b298c7d82a3b9404cab72e900421bc81ff8ff1,5490d48f7ae7a07411e3cfb4aca87cc7022c57eb,2d89547697dd8fbdc280c4dcf81a69fc8e827bde,240e5160f3b52543864a80d2fd2d617fb7b24d29,dda8722348297a255df70b60f4a67f659bac3548,3758401bc778720491537e58de3cd0cc7d393151,c52600e894b3d8fd3cd344f818d06e809d30defe,08330010641c52b2731271e55969e8d01e395e74,a63ef1f5646cdbc4e77fab23daf23e028d74960d,7cc7e1974e95c876605a269151f59778f4633979,9b3758d5b013937376c17ec209666e921e0cb014,0a89a26053176aea17e8adf8579b0f49bb9ece26,1c107963f08cc71194be1fe494d4ec4287ce18e8,a2eb72fd5e5ae6bdd1727e5e0e4d56587f5f09c0,c153b4f9b5ae4e406dedf0b53b2f7207904cfc1f,ea2e41836bc8b3b2ec8d9d349ca62a4316511d4b,c361437525de4bebf0eadb92eac07cb672712d23,d1f99d590db2ba06a93b8aa19c8b104fd7e43428,df0c65e00108f837e85cb0366962d38783248d34,092e82d5bc767e4941f8bc72d8dc296212e24f0d,8ec48f85d6018e3d13fd1503fc5bdb9042d3f678,477a12afed4f7c2f3dc3d20b75eb03c59cbf4c4f,3472c3dd2628d9927f7ef3f8e8915720525a1eb2,c39638990be667d601036fec65587d2f78311983,710bef4dc81fe01b42591678c15cd76c9081453d,9ae289683ab2f9f4214b95897e99966a2684e169,8844eee0e18d05c9298cb85624fc001c4bc79a91,37fb3323dda9a06a657324a996158fa35e8561a2,58febf2bdb4b1e4fbe2045d9e4f174d948a76e10,927dd7a0c7acf4afc0aa0bfdcebffe30b634254c,8daca0e1fa154f15f6b5f7a3f28ad4d3555282e3,417995101980786d51b59379bf18a6ac65226a02,209553fd414cb7e3386643f30219e4c729a41722,72511af906e753f1010dd9e05b483c1b636a5f03,51b36d018dd0c436702155d874996594bc27629c,480db9dd08e80fa92da423137e1f13a7d8e12490,3fc768f033c42724c5a011bc49bb90b9bdbaf37f,ad306cc07c259dae73e336bf936d97f55ce72f6c,f8f1e5696a622d1f842a5699b7660cc51290f576,ca78629d359fc3a2a7fe36d70f51acca7a9795c3,114e3facc1f8d966a5c1d2f0fe77dede291fd896,8300d30eab6865729c4957792fd781d6f0f45053,322b0665dc36d0a41ceb5e228728794181cd95c2'
  $m=(& $node $orch candidate-manifest --repo $repo --base $baseSha --sha $ExpectedSha --prior $priorSha --out $pre)|ConvertFrom-Json;Require ($LASTEXITCODE -eq 0 -and -not $m.error) 'LOCAL_ECO_FINAL_MANIFEST_REFUSED'
  $pl=(& $node $pa plan --pre $pre --worktree $rt --payload $repo)|ConvertFrom-Json
  if($LASTEXITCODE -ne 0){if($pl.drift){Write-Host ('[ROUGE] fichiers du runtime differents de l etat de base attendu : '+($pl.drift -join ', '))};throw 'LOCAL_ECO_FINAL_RUNTIME_DRIFT'}
  Write-Host ('[ACQUIS] prevalidation OK : '+$m.files+' fichier(s) a installer, '+$pl.already+' deja a jour, '+$m.migrations.Count+' migration(s) ; M06 non touche')
  # Native P16 lifecycle: stop before applying, wait for fresh supervisor proof.
  Require ($tg.service -ceq 'Komerce-V44-Recette-P16' -and $tg.port -eq 3918 -and $mg.port -eq 3917 -and $tg.fingerprint -cne $mg.fingerprint) 'P16_NATIVE_TARGET_REFUSED'
  $state=Join-Path $env:LOCALAPPDATA 'Komerce\Recette\service-p16\state.json'
  $curl=Join-Path $env:SystemRoot 'System32\curl.exe'
  $bk=Join-Path $work ('backup-native-'+(Get-Date).ToString('yyyyMMdd-HHmmssfff'))
  $ml=@(Get-NetTCPConnection -LocalPort $mg.port -State Listen)
  Require ($ml.Count -gt 0 -and @($ml|Where-Object {$_.OwningProcess -ne $ml[0].OwningProcess -or $_.LocalAddress -ne '127.0.0.1'}).Count -eq 0) 'M06_IDENTITY_REFUSED'
  $m06pid=$ml[0].OwningProcess
  function Assert-M06Native {
   $ml=@(Get-NetTCPConnection -LocalPort $mg.port -State Listen)
   Require ($ml.Count -gt 0 -and @($ml|Where-Object {$_.OwningProcess -ne $m06pid -or $_.LocalAddress -ne '127.0.0.1'}).Count -eq 0) 'M06_PID_CHANGED'
   # lecture seule de M06 ; machine chargee pendant l'arret/redemarrage de P16 : 3 essais, 15 s chacun
   $okM=$false;for($iM=0;$iM -lt 3 -and -not $okM;$iM++){if($iM){Start-Sleep -Seconds 5};$v=$null;$raw=(& $curl --noproxy '*' --silent --fail --max-time 15 ('http://127.0.0.1:'+$mg.port+'/health/version'));if($LASTEXITCODE -eq 0){try{$v=$raw|ConvertFrom-Json}catch{}};$okM=($v -and $v.commit -ceq $mg.sha)}
   Require $okM 'M06_HTTP_FAILED'
  }
  function Stop-P16Native {
   $ls=@(Get-NetTCPConnection -LocalPort $tg.port -State Listen -ErrorAction SilentlyContinue)
   $op=0;$ci=$null
   if($ls.Count){
    $old=Get-Content -LiteralPath $state -Raw|ConvertFrom-Json
    $op=[int]$old.pid
    $ci=Get-CimInstance Win32_Process -Filter ('ProcessId='+$op)
    Require ($old.fingerprint -ceq $tg.fingerprint -and $op -gt 0 -and $op -ne $m06pid -and $ci -and $ci.ExecutablePath -ieq $node -and $ci.CommandLine -like "*$rt\server.js*" -and @($ls|Where-Object {$_.OwningProcess -ne $op -or $_.LocalAddress -ne '127.0.0.1'}).Count -eq 0) 'P16_IDENTITY_REFUSED'
   }
   Stop-ScheduledTask -TaskName $tg.service
   $dl=(Get-Date).AddSeconds(60)
   while((Get-ScheduledTask -TaskName $tg.service).State -eq 'Running' -and (Get-Date) -lt $dl){Start-Sleep -Milliseconds 500}
   Require ((Get-ScheduledTask -TaskName $tg.service).State -eq 'Ready') 'P16_TASK_NOT_STOPPED'
   $ls=@(Get-NetTCPConnection -LocalPort $tg.port -State Listen -ErrorAction SilentlyContinue)
   if($ls.Count){
    Require ($op -gt 0 -and @($ls|Where-Object {$_.OwningProcess -ne $op -or $_.LocalAddress -ne '127.0.0.1'}).Count -eq 0) 'P16_ORPHAN_IDENTITY_REFUSED'
    $ci2=Get-CimInstance Win32_Process -Filter ('ProcessId='+$op)
    Require ($ci2 -and $ci2.CreationDate -eq $ci.CreationDate -and $ci2.ExecutablePath -ieq $node -and $ci2.CommandLine -ceq $ci.CommandLine) 'P16_ORPHAN_CHANGED'
    Stop-Process -Id $op -Force
   }
   Start-Sleep -Seconds 2
   Require (@(Get-NetTCPConnection -LocalPort $tg.port -State Listen -ErrorAction SilentlyContinue).Count -eq 0) 'P16_PORT_NOT_RELEASED'
   Write-Host '[VERT] P16 arrete, port libere'
  }
  function Start-P16Native {
   $t0=[DateTime]::UtcNow
   Start-ScheduledTask -TaskName $tg.service
   $dl=(Get-Date).AddMinutes(12);$last=''
   while((Get-Date) -lt $dl){
    Start-Sleep -Seconds 2
    try{$st=Get-Content -LiteralPath $state -Raw|ConvertFrom-Json;$stamp=([DateTimeOffset]::Parse($st.utc)).UtcDateTime}catch{continue}
    if($stamp -lt $t0){continue}
    $msg="$($st.status) $($st.reason) PID=$($st.pid)"
    if($msg -ne $last){Write-Host "[NATIF] $msg";$last=$msg}
    if($st.status -ceq 'FAILED'){throw ('P16_NATIVE_FAILED: '+$st.reason)}
    if($st.status -cne 'READY' -or $st.fingerprint -cne $tg.fingerprint -or $st.pid -le 0 -or $st.pid -eq $m06pid){continue}
    $ls=@(Get-NetTCPConnection -LocalPort $tg.port -State Listen -ErrorAction SilentlyContinue)
    if(!$ls.Count -or @($ls|Where-Object {$_.OwningProcess -ne $st.pid -or $_.LocalAddress -ne '127.0.0.1'}).Count){continue}
    $ci=Get-CimInstance Win32_Process -Filter ('ProcessId='+$st.pid)
    if(!$ci -or $ci.ExecutablePath -ine $node -or $ci.CommandLine -notlike "*$rt\server.js*"){continue}
    try{
     $v=(& $curl --noproxy '*' --silent --fail --max-time 5 ('http://127.0.0.1:'+$tg.port+'/health/version'))|ConvertFrom-Json
     if($LASTEXITCODE -ne 0 -or $v.commit -cne $tg.sha){continue}
     $h=(& $curl --noproxy '*' --silent --fail --max-time 5 ('http://127.0.0.1:'+$tg.port+'/health'))|ConvertFrom-Json
     if($LASTEXITCODE -ne 0 -or $h.target.db_fingerprint -cne $tg.fingerprint){continue}
    }catch{continue}
    Assert-M06Native
    return
   }
   throw 'P16_NATIVE_READY_TIMEOUT'
  }
  Assert-M06Native
  if($pl.toApply -gt 0){
   New-Item -ItemType Directory -Force -Path $bk|Out-Null
   foreach($c in @(Get-ChildItem -LiteralPath $cache -Filter 'p16-checkpoints-*' -ErrorAction SilentlyContinue)){Copy-Item -LiteralPath $c.FullName -Destination (Join-Path $bk 'checkpoints') -Recurse -Force}
   Stop-P16Native
   Assert-M06Native
   $ap=(& $node $pa apply --pre $pre --worktree $rt --payload $repo --backup $bk)|ConvertFrom-Json
   Require ($LASTEXITCODE -eq 0 -and -not $ap.error -and @($ap.applied).Count -eq $pl.toApply) ('P16_APPLY_FAILED_BACKUP='+$bk)
   $p=(& $node $pa plan --pre $pre --worktree $rt --payload $repo)|ConvertFrom-Json
   Require ($LASTEXITCODE -eq 0 -and $p.toApply -eq 0 -and $p.already -eq $m.files -and @($p.drift).Count -eq 0) ('P16_POST_INSTALL_REFUSED_BACKUP='+$bk)
   Write-Host ('[VERT] empreintes conformes : '+$p.already+' ; sauvegarde '+$bk)
   # No automatic rollback while a native startup may still be in progress.
   try{Start-P16Native}catch{throw ('P16_NATIVE_RECOVERY_REQUIRED: '+$_.Exception.Message+' ; BACKUP='+$bk)}
  }else{
   Write-Host '[ACQUIS] runtime deja au niveau du candidat'
   # Even an already-applied candidate must have a proven live runtime.
   $st=Get-Content -LiteralPath $state -Raw|ConvertFrom-Json
   $ls=@(Get-NetTCPConnection -LocalPort $tg.port -State Listen -ErrorAction SilentlyContinue)
   if($st.status -cne 'READY' -or $st.fingerprint -cne $tg.fingerprint -or !$ls.Count -or @($ls|Where-Object {$_.OwningProcess -ne $st.pid -or $_.LocalAddress -ne '127.0.0.1'}).Count){Stop-P16Native;Start-P16Native}
   else{
    $h=(& $curl --noproxy '*' --silent --fail --max-time 5 ('http://127.0.0.1:'+$tg.port+'/health'))|ConvertFrom-Json
    Require ($LASTEXITCODE -eq 0 -and $h.target.db_fingerprint -ceq $tg.fingerprint) 'P16_EXISTING_HEALTH_REFUSED'
   }
  }
  Assert-M06Native
  Write-Host '[VERT] P16 CANDIDATE READY - M06 UNCHANGED'
  if($InstallOnly){Write-Host '[ACQUIS] -XrOnly : acquis KM ECO01-08/12 conserves, parcours KM non relu ; reprise XR seule' -ForegroundColor Green;exit 10}
  # 4. qualification ciblee ECO + ergonomie Chromium 1440/390 ; les acquis sont relus (resume), jamais rejoues
  $q=@{Command='p16';Target='P16';Mode=$(if($Mode){$Mode}else{'resume'});Scope=$(if($Guided){'P16.4-ECO'}else{'P16.4-ECO,P16.4-ERGO,P16.4-LOC'});Market=$(if($Market){$Market}else{'KM'});CandidateSha=$ExpectedSha}
  if($AuthorizeEcoWrite){$q.AuthorizeEcoWrite=$true};if($AuthorizeLocWrite){$q.AuthorizeLocWrite=$true};if($Interactive){$q.Interactive=$true};if($AuthorizeMarkets){$q.AuthorizeMarkets=$AuthorizeMarkets};if($EcoPolicyFile){$q.EcoPolicyFile=$EcoPolicyFile};if($AuthorizeOwnersFor){$q.AuthorizeOwnersFor=$AuthorizeOwnersFor};if($AcceptInstance){$q.AcceptInstance=$AcceptInstance};if($StepByStep){$q.StepByStep=$true};if($Guided){$q.Guided=$true;$q.GuidedScenario=$GuidedScenario};if($SlowMo){$q.SlowMo=$SlowMo}
  & $PSCommandPath @q
  exit $LASTEXITCODE
 }
 if($Command -ceq 'p16' -or ($Target -ceq 'P16' -and $Command -in @('status','resume'))){
  # --- cible P16 : registre unique, aucune ecriture M06, identite durable verifiee par le runner ---
  if($Command -ceq 'status'){$m='readback'}elseif($Mode){$m=$Mode}else{$m='resume'}
  $psi=New-Object Diagnostics.ProcessStartInfo
  $psi.FileName=$node;$psi.UseShellExecute=$false
  $psi.EnvironmentVariables.Clear()
  $okMode=(($m -ceq 'replay' -and $Only) -or ($m -ceq 'new' -and !$Only) -or ($m -ceq 'resume' -and !$Only) -or ($m -ceq 'readback'))
  Require $okMode 'LOCAL_P16_MODE_ONLY_MISMATCH'
  Require (!$EcoOpenProof -or ($Scope -ceq 'P16.4-ECO' -and $Market -ceq 'KM' -and $m -ceq 'resume' -and !$Guided -and !$ErgoReview)) 'LOCAL_P16_ECO_OPEN_NEEDS_RESUME_SCOPE_KM'
  Require (!$EcoOpenProof -or ($EcoPolicyFile -and (Test-Path -LiteralPath $EcoPolicyFile))) 'LOCAL_P16_ECO_OPEN_NEEDS_POLICY_FILE'
  Require (!$EcoOpenProof -or ([Environment]::UserInteractive -and -not [Console]::IsInputRedirected)) 'LOCAL_P16_ECO_OPEN_NEEDS_INTERACTIVE_CONSOLE'
  Require (!$ErgoReview -or ($m -ceq 'readback' -and !$AuthorizeEcoWrite -and !$AuthorizeLocWrite -and !$Guided)) 'LOCAL_P16_ERGO_REVIEW_READONLY_ONLY'
  Require (!$Guided -or ($Scope -ceq 'P16.4-ECO' -and $Market -ceq 'KM' -and $m -ceq 'resume' -and [Environment]::UserInteractive -and -not [Console]::IsInputRedirected)) 'LOCAL_P16_GUIDED_REQUIRES_KM_ECO_RESUME_CONSOLE'
  Require ($Scope -cmatch '^(all|KM-A|KM-B|P16[.](?:[2-7]|4-ECO|4-ERGO|4-LOC)(,P16[.](?:[2-7]|4-ECO|4-ERGO|4-LOC))*)$') 'LOCAL_P16_SCOPE_INVALID'
  Require (!$AcceptInstance -or $AcceptInstance -cmatch '^[a-f0-9]{24}$') 'LOCAL_P16_ACCEPT_INSTANCE_INVALID'
  $tg=(& $node $orch registry P16)|ConvertFrom-Json;$mg=(& $node $orch registry M06)|ConvertFrom-Json
  Require ($tg.port -ne $mg.port -and $tg.database -cne $mg.database -and $tg.fingerprint -cne $mg.fingerprint) 'LOCAL_P16_TARGET_IS_M06'
  $p16dir=Join-Path $PSScriptRoot 'p16'
  $p16rt=Join-Path $root $tg.runtime
  $p16run=Join-Path $p16dir $(if($ErgoReview){'Ergo-Review.cjs'}else{'Run-P16.cjs'});$p16lots=Join-Path $p16dir 'Lots-P16.cjs';$p16guard=Join-Path $p16dir 'Guard-P16.cjs'
  foreach($f in @($chrome,$vault,$p16run,$p16lots,$p16guard,(Join-Path $p16rt 'node_modules\pg\package.json'),(Join-Path $p16rt 'node_modules\playwright\package.json'))){Require (Test-Path -LiteralPath $f) 'LOCAL_P16_DEPENDENCY_MISSING'}
  Require (!(Test-Path -LiteralPath (Join-Path $p16rt '.env'))) 'LOCAL_P16_RUNTIME_ENV_FILE_PRESENT'
  $ls=@(Get-NetTCPConnection -LocalPort $tg.port -State Listen -ErrorAction SilentlyContinue)
  Require ($ls.Count -gt 0 -and @($ls|Where-Object{$_.LocalAddress -ne '127.0.0.1'}).Count -eq 0) 'LOCAL_P16_LISTENER_MISMATCH'
  # superviseur persistant : service Windows OU tache planifiee (Install-P16-Supervisor.ps1) et listener present
  $sup='ABSENT';$svc=Get-Service -Name $tg.service -ErrorAction SilentlyContinue;if($svc -and $svc.Status -eq 'Running'){$sup='RUNNING'}
  $tsk=Get-ScheduledTask -TaskName $tg.service -ErrorAction SilentlyContinue;if($tsk -and $tsk.State -in @('Ready','Running')){$sup='RUNNING'}
  $cred=Import-Clixml -LiteralPath $vault;Require ($cred -is [PSCredential] -and $cred.UserName -ceq 'postgres') 'LOCAL_VAULT_INVALID'
  $mv=@{}
  foreach($e in (Get-ChildItem -LiteralPath (Split-Path $vault) -Filter '*.xml')){
   $a=Import-Clixml -LiteralPath $e.FullName
   if($a -is [PSCredential] -and ($a.UserName -ceq 'admin@komerce.km' -or $a.UserName -match '@(komerce[.]test|recette[.]komerce[.]invalid)$')){Require (!$mv.ContainsKey($a.UserName)) 'LOCAL_VAULT_DUPLICATE_EMAIL';$mv[$a.UserName]=@{email=$a.UserName;password=$a.GetNetworkCredential().Password}}
  }
  $m06j=Join-Path $cache ($mg.journalPrefix+$mg.fingerprint)
  function Digest06{if(Test-Path -LiteralPath $m06j){((Get-ChildItem -LiteralPath $m06j -File -Filter '*.json'|Sort-Object Name|ForEach-Object{$_.Name+':'+(Get-FileHash -LiteralPath $_.FullName).Hash}) -join ';')}else{'ABSENT'}}
  $before06=Digest06
  $lotsAll=@('P16.2','P16.3','P16.4','P16.4-ECO','P16.4-ERGO','P16.4-LOC','P16.5','P16.6','P16.7')
  $sel=if($Scope -ceq 'KM-A'){@('P16.3','P16.4')}elseif($Scope -ceq 'KM-B'){@('P16.5','P16.6','P16.7')}elseif($Scope -ceq 'all'){$lotsAll}else{@($Scope.Split(','))}
  if($Market -ceq 'all'){$mk='GROUPE,KM,CM,CG'}elseif($Market){$mk=$Market}else{$mk='KM'}
  if(!$HistoryReport){$hr=Join-Path $cache 'p16-2026-12-19T01-45-21-657Z-6eb704\report.json';if(Test-Path -LiteralPath $hr){$HistoryReport=$hr}}
  foreach($n in @('SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','COMSPEC','PATHEXT','SystemDrive','USERNAME','HOMEDRIVE','HOMEPATH','ProgramData')){$x=[Environment]::GetEnvironmentVariable($n);if($x){$psi.EnvironmentVariables[$n]=$x}}
  $psi.EnvironmentVariables['PATH']=(Split-Path $node)+';'+$env:SystemRoot+'\System32;'+$env:SystemRoot
  $psi.EnvironmentVariables['NODE_ENV']='test';$psi.EnvironmentVariables['KOMERCE_ENV']='test';$psi.EnvironmentVariables['NO_PROXY']='*'
  $psi.EnvironmentVariables['NODE_PATH']=Join-Path $p16rt 'node_modules'
  $psi.EnvironmentVariables['KOMERCE_RECIPE_RUNTIME']=$p16rt
  $psi.EnvironmentVariables['KOMERCE_RECIPE_SHA']=$tg.sha
  $psi.EnvironmentVariables['KOMERCE_RECIPE_DB_FINGERPRINT']=$tg.fingerprint
  $psi.EnvironmentVariables['KOMERCE_RECIPE_PG_PASSWORD']=$cred.GetNetworkCredential().Password
  $psi.EnvironmentVariables['KOMERCE_RECIPE_MARKET_VAULT']=ConvertTo-Json -Compress -Depth 4 -InputObject $mv
  $psi.EnvironmentVariables['KOMERCE_RECIPE_CACHE']=$cache
  $psi.EnvironmentVariables['KOMERCE_RECIPE_CHROME']=$chrome
  $psi.EnvironmentVariables['KOMERCE_P16_STEPS']=($sel -join ',')
  $psi.EnvironmentVariables['KOMERCE_P16_MODE']=$m
  $psi.EnvironmentVariables['KOMERCE_P16_ONLY']=$Only
  $psi.EnvironmentVariables['KOMERCE_P16_REPLAY_SEQ']=[string]$ReplaySeq
  $psi.EnvironmentVariables['KOMERCE_P16_MARKETS']=$mk
  $psi.EnvironmentVariables['KOMERCE_P16_ACCEPT_INSTANCE']=$AcceptInstance
  $psi.EnvironmentVariables['KOMERCE_P16_STEPBYSTEP']=$(if($StepByStep){'1'}else{'0'})
  $psi.EnvironmentVariables['KOMERCE_P16_PAUSE']=[string]$Pause
  $psi.EnvironmentVariables['KOMERCE_P16_SLOWMO']=$(if($Guided){'800'}else{[string]$SlowMo})
  $psi.EnvironmentVariables['KOMERCE_P16_ECO_OPEN']=$(if($EcoOpenProof){'XR'}else{'0'})
  $psi.EnvironmentVariables['KOMERCE_P16_GUIDED']=$(if($Guided){'1'}else{'0'})
  $psi.EnvironmentVariables['KOMERCE_P16_GUIDED_SCENARIO']=$GuidedScenario
  $psi.EnvironmentVariables['KOMERCE_P16_SUPERVISOR']=$sup
  $psi.EnvironmentVariables['KOMERCE_P16_PIN_RUNTIME']=$(if($PinRuntime){'1'}else{'0'})
  $psi.EnvironmentVariables['KOMERCE_P16_ALLOW_CANONICAL']=$(if($AllowCanonical){'1'}else{'0'})
  $psi.EnvironmentVariables['KOMERCE_P16_FALLBACK_CENTER']=$FallbackCenter
  # P16.4-ECO : ecriture native de politique uniquement sur autorisation explicite ; valeurs fournies par le proprietaire (aucun defaut)
  Require (!$AuthorizeEcoWrite -or ($m -in @('resume','replay','new') -and ($Interactive -or ($EcoPolicyFile -and (Test-Path -LiteralPath $EcoPolicyFile))))) 'LOCAL_P16_ECO_WRITE_REQUIRES_MODE_AND_POLICY_FILE_OR_INTERACTIVE'
  Require (!$Interactive -or ([Environment]::UserInteractive -and -not [Console]::IsInputRedirected)) 'LOCAL_P16_INTERACTIVE_REQUIRES_CONSOLE'
  Require (!$EcoPolicyFile -or (Test-Path -LiteralPath $EcoPolicyFile)) 'LOCAL_P16_POLICY_FILE_UNREADABLE'
  $psi.EnvironmentVariables['KOMERCE_P16_ECO_WRITE']=$(if($AuthorizeEcoWrite){'1'}else{'0'})
  Require (!$AuthorizeLocWrite -or ($m -in @('resume','replay','new') -and ($Interactive -or ($EcoPolicyFile -and (Test-Path -LiteralPath $EcoPolicyFile))))) 'LOCAL_P16_LOC_WRITE_REQUIRES_MODE_AND_POLICY_FILE_OR_INTERACTIVE'
  $psi.EnvironmentVariables['KOMERCE_P16_LOC_WRITE']=$(if($AuthorizeLocWrite){'1'}else{'0'})
  $psi.EnvironmentVariables['KOMERCE_P16_LOC_AUTO']=$(if($LocAuto){'1'}else{'0'})
  $psi.EnvironmentVariables['KOMERCE_P16_ECO_POLICY_FILE']=$EcoPolicyFile
  # affectation des responsables : KM pilote d'abord ; CM/CG uniquement si le lanceur les autorise explicitement (jamais implicite)
  Require (!$AuthorizeOwnersFor -or ($AuthorizeEcoWrite -and $EcoPolicyFile)) 'LOCAL_P16_OWNERS_REQUIRE_ECO_WRITE_AND_POLICY_FILE'
  # ecritures par marche : KM par defaut ; CM et CG seulement par autorisation explicite et distincte, apres le pilote KM
  Require (!$AuthorizeMarkets -or $AuthorizeMarkets -notmatch '(CM|CG)' -or $AuthorizeMarkets -match '^KM(,|$)') 'LOCAL_P16_WRITE_MARKETS_KM_PILOT_FIRST'
  $psi.EnvironmentVariables['KOMERCE_P16_WRITE_MARKETS']=$(if($AuthorizeMarkets){$AuthorizeMarkets}else{'KM'})
  $psi.EnvironmentVariables['KOMERCE_P16_INTERACTIVE']=$(if($Interactive){'1'}else{'0'})
  Require (!$AuthorizeOwnersFor -or $AuthorizeOwnersFor -notmatch '(CM|CG)' -or $AuthorizeOwnersFor -match '^KM(,|$)') 'LOCAL_P16_OWNERS_KM_PILOT_FIRST'
  $psi.EnvironmentVariables['KOMERCE_P16_ECO_OWNERS_MARKETS']=$AuthorizeOwnersFor
  $psi.EnvironmentVariables['KOMERCE_P16_ERGO_PROFILES']=$ErgoProfiles;$psi.EnvironmentVariables['KOMERCE_P16_ERGO_REPLAY']=$ErgoReplay
  $psi.EnvironmentVariables['KOMERCE_P16_CANDIDATE_SHA']=$CandidateSha
  $psi.EnvironmentVariables['KOMERCE_P16_ECO_OWNERS']=$(if($env:KOMERCE_P16_ECO_OWNERS -ceq '1'){'1'}else{'0'})
  $psi.EnvironmentVariables['KOMERCE_P16_HISTORY_REPORT']=$HistoryReport
  $psi.EnvironmentVariables['KOMERCE_P16_LISTENER_LOOPBACK']='1'
  $psi.EnvironmentVariables['KOMERCE_P16_GUARD']='1'
  $psi.WorkingDirectory=$p16dir
  $psi.Arguments='--require "'+$p16guard+'" "'+$p16run+'"'
  $mv=$null;$a=$null
  Write-Host ('[ACQUIS] P16.1 cible isolee - HTTP '+$tg.port+' / '+$tg.database+' (M06 exclu, aucune ecriture M06) | mode '+$m+' | selection explicite : '+$mk+' (P16.2 = tous les perimetres choisis ; P16.3-P16.5 = marches choisis ; P16.6 = KM,CM,CG) | Chromium visible') -ForegroundColor Green
  $proc=[Diagnostics.Process]::Start($psi);$proc.WaitForExit();$code=$proc.ExitCode
  Require ((Digest06) -ceq $before06) 'LOCAL_P16_M06_JOURNAL_CHANGED'
  $names=@{0='CERTIFIE';1='ERREUR_RUNNER';10='RUNNER_OK_NOT_PROVEN';20='FAIL';30='BLOCKED'}
  Write-Host ('[RUNNER EXIT] '+$code+' '+$names[[int]$code])
  exit $code
 }
 $psi=New-Object Diagnostics.ProcessStartInfo
 $psi.FileName=$node
 $psi.WorkingDirectory=$PSScriptRoot
 $psi.UseShellExecute=$false
 $psi.EnvironmentVariables.Clear()
 foreach($n in @('SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','COMSPEC','PATHEXT','SystemDrive','USERNAME','HOMEDRIVE','HOMEPATH','ProgramData')){
  $v=[Environment]::GetEnvironmentVariable($n);if($v){$psi.EnvironmentVariables[$n]=$v}
 }
 $psi.EnvironmentVariables['PATH']=(Split-Path $node)+';'+$env:SystemRoot+'\System32;'+$env:SystemRoot
 $psi.EnvironmentVariables['NODE_ENV']='test'
 $psi.EnvironmentVariables['KOMERCE_ENV']='test'
 $psi.EnvironmentVariables['NO_PROXY']='*'
 if($KmDesktop){Require ($Command -ceq 'audit-v44' -and !$MockOnly -and !$HubOnly -and !$LinkCensus) 'LOCAL_KM_DESKTOP_ONLY';$psi.EnvironmentVariables['KOMERCE_AUDIT_KM_DESKTOP']='1'}
 if($LinkCensus){Require ($Command -ceq 'audit-v44' -and !$MockOnly -and !$HubOnly) 'LOCAL_LINK_CENSUS_ONLY';$psi.EnvironmentVariables['KOMERCE_AUDIT_LINK_CENSUS']='1'}
 if($HubOnly){Require ($Command -ceq 'audit-v44' -and !$MockOnly) 'LOCAL_HUB_AUDIT_ONLY';$psi.EnvironmentVariables['KOMERCE_AUDIT_HUB_ONLY']='1'}
 if($MockOnly){Require ($Command -ceq 'audit-v44') 'LOCAL_MOCK_AUDIT_ONLY';$psi.EnvironmentVariables['KOMERCE_AUDIT_MOCK_ONLY']='1'}
 if($Visible){
  Require ($Command -ceq 'audit-v44') 'LOCAL_VISIBLE_AUDIT_ONLY'
  $psi.EnvironmentVariables['KOMERCE_AUDIT_VISIBLE']='1'
  $psi.EnvironmentVariables['KOMERCE_AUDIT_SLOW_MO']=[string]$SlowMo
  $psi.EnvironmentVariables['KOMERCE_AUDIT_SCREEN_PAUSE']=[string]$ScreenPause
 }
 # Pass only the explicit, non-secret fixture IDs. The server independently attests its own opt-in and matching set.
 if($env:KOMERCE_LOCAL_C04_SKU_IDS){
  $c04=@($env:KOMERCE_LOCAL_C04_SKU_IDS.Split(',')|ForEach-Object {$_.Trim().ToLowerInvariant()})
  Require ($c04.Count -eq 3 -and @($c04|Sort-Object -Unique).Count -eq 3 -and @($c04|Where-Object {$_ -cnotmatch '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'}).Count -eq 0) 'LOCAL_C04_EXACT_THREE_FIXTURE_SKUS_REQUIRED'
  $psi.EnvironmentVariables['KOMERCE_LOCAL_C04_SKU_IDS']=($c04 -join ',')
 }
 $psi.Arguments='--require "'+$runnerGuard+'" "'+$cli+'" '+$Command
 if($Command -ceq 'coverage'){Require ($Scenario -ceq 'all') 'LOCAL_COVERAGE_SCOPE_INVALID';$psi.Arguments+=' all'}elseif($Command -ceq 'plan'){
  Require ($Scenario -cmatch '^(M0[1-6]|N(0[1-9]|[1-3][0-9]|40)|all)$') 'LOCAL_SCENARIO_UNKNOWN'
  $psi.Arguments+=' '+$Scenario
 }else{
  if($Command -in @('audit-v44','audit-guide')){Require ($Scenario -ceq 'all') 'LOCAL_AUDIT_SCOPE_INVALID';$psi.Arguments+=' all'}elseif($Command -eq 'preflight'){Require ($Scenario -ceq 'all') 'LOCAL_PREFLIGHT_SCOPE_INVALID';$psi.Arguments+=' all'}elseif($Command -eq 'batch'){Require ($Scenario -cmatch '^(all|sweep|retry|dry-run|M06-C04-KM|M06-contract-KM|N(26a|27|38)-(KM|CM|CG)|(storefront|local-stock|M02|N31|N09|N01|N02|N05)(-(KM|CM|CG))?)$') 'LOCAL_BATCH_UNKNOWN';$psi.Arguments+=' '+$Scenario}elseif($Command -in @('diagnose','prepare','test','resume','retest','inspect-pickup')){Require ($Scenario -ceq 'M06') 'LOCAL_DIAGNOSTIC_PROFILE_REQUIRED';$psi.Arguments+=' M06'}else{Require (!$Scenario) 'LOCAL_STATUS_ARGUMENT_INVALID'}
  Require ($ExpectedSha -cmatch '^[a-f0-9]{40}$' -and $ExpectedFingerprint -cmatch '^[a-f0-9]{24}$') 'LOCAL_EXPLICIT_TARGET_PIN_REQUIRED'
  if($Command -ceq 'batch' -and $Scenario -in @('sweep','retry','dry-run')){
   Require ($ExpectedRunnerSha -cmatch '^[a-f0-9]{40}$') 'LOCAL_EXPLICIT_RUNNER_PIN_REQUIRED'
   $runnerRoot=& git.exe -C $PSScriptRoot rev-parse --show-toplevel;Require ($LASTEXITCODE -eq 0) 'LOCAL_RUNNER_ROOT_REQUIRED'
   $runnerHead=& git.exe -C $runnerRoot rev-parse HEAD;Require ($LASTEXITCODE -eq 0 -and $runnerHead -ceq $ExpectedRunnerSha) 'LOCAL_RUNNER_SHA_DRIFT'
   $runnerDirty=@(& git.exe -C $runnerRoot status --porcelain --untracked-files=normal -- scripts/recette/local scripts/recette/canonical docs/recette);Require ($LASTEXITCODE -eq 0 -and $runnerDirty.Count -eq 0) 'LOCAL_RUNNER_DIRTY'
   $psi.EnvironmentVariables['KOMERCE_RECIPE_RUNNER_SHA']=$ExpectedRunnerSha
  }
  $runtime=Join-Path $root ('komerce-runtime-main-'+$ExpectedSha.Substring(0,9))
  foreach($p in @($chrome,$serverGuard,$vault,(Join-Path $runtime 'node_modules\pg\package.json'))){
   Require (Test-Path -LiteralPath $p) 'LOCAL_DEPENDENCY_MISSING'
  }
  $lock=[IO.File]::Open((Join-Path $cache 'main-alignment.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  $state=Get-Content -LiteralPath (Join-Path $serviceHome 'state.json') -Raw|ConvertFrom-Json
  Require ($state.status -ceq 'READY' -and $state.fingerprint -ceq $ExpectedFingerprint) 'LOCAL_SERVICE_STATE_MISMATCH'
  $head=(& git.exe -C $runtime rev-parse HEAD);Require ($LASTEXITCODE -eq 0 -and $head -ceq $ExpectedSha) 'LOCAL_RUNTIME_SHA_DRIFT'
  $dirty=@(& git.exe -C $runtime diff --name-only HEAD);Require ($LASTEXITCODE -eq 0 -and @($dirty|Where-Object {$_ -notin @('bootstrap/v44-front.js','middleware/rate-limit.js')}).Count -eq 0) 'LOCAL_RUNTIME_UNEXPECTED_DIFF'
  Require (!(Test-Path -LiteralPath (Join-Path $runtime '.env'))) 'LOCAL_RUNTIME_ENV_FILE_PRESENT'
  $listeners=@(Get-NetTCPConnection -LocalPort 3917 -State Listen)
  Require ($listeners.Count -gt 0 -and @($listeners|Where-Object {$_.LocalAddress -ne '127.0.0.1' -or $_.OwningProcess -ne $state.pid}).Count -eq 0) 'LOCAL_LISTENER_MISMATCH'
  $server=Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$state.pid)
  Require ($server.ExecutablePath -ieq $node -and $server.CommandLine -match 'network-guard[.]cjs' -and $server.CommandLine.IndexOf((Join-Path $runtime 'server.js'),[StringComparison]::OrdinalIgnoreCase) -ge 0) 'LOCAL_SERVER_PROCESS_MISMATCH'
  Require (@(Get-NetFirewallProfile|Where-Object {!$_.Enabled}).Count -eq 0) 'LOCAL_FIREWALL_DISABLED'
  $rules=@(Get-NetFirewallRule -PolicyStore ActiveStore -Group 'Komerce-Local-Isolation'|Where-Object {$_.Enabled -eq 'True' -and $_.Action -eq 'Block'})
  foreach($app in @($node,$chrome)){foreach($dir in @('Inbound','Outbound')){
   Require (@($rules|Where-Object {$_.Direction -eq $dir}|Get-NetFirewallApplicationFilter|Where-Object {$_.Program -ieq $app}).Count -gt 0) 'LOCAL_FIREWALL_RULE_MISSING'
  }}
  $h=[Security.Cryptography.SHA256]::Create()
  try{$gh=([BitConverter]::ToString($h.ComputeHash([Text.Encoding]::UTF8.GetBytes([IO.File]::ReadAllText($serverGuard).Replace([string][char]13+[char]10,[string][char]10).Trim())))).Replace('-','').ToLowerInvariant()}finally{$h.Dispose()}
  Require ($gh -ceq '86fab592416fbc1178f91bf3961b469687fcbc28203c8be91ce78174acf28b71') 'LOCAL_SERVER_GUARD_DRIFT'
  $cred=Import-Clixml -LiteralPath $vault
  Require ($cred -is [PSCredential] -and $cred.UserName -ceq 'postgres') 'LOCAL_VAULT_INVALID'
  $psi.EnvironmentVariables['KOMERCE_RECIPE_RUNTIME']=$runtime
  $psi.EnvironmentVariables['NODE_PATH']=Join-Path $runtime 'node_modules'
  $psi.EnvironmentVariables['KOMERCE_RECIPE_SHA']=$ExpectedSha
  $psi.EnvironmentVariables['KOMERCE_RECIPE_DB_FINGERPRINT']=$ExpectedFingerprint
  $psi.EnvironmentVariables['KOMERCE_RECIPE_PG_PASSWORD']=$cred.GetNetworkCredential().Password
  if($Command -eq 'inspect-pickup'){$psi.EnvironmentVariables['KOMERCE_RECIPE_CACHE']=$cache}
  if($Command -in @('test','resume','retest','batch')){
   Require (!(Test-Path -LiteralPath (Join-Path $cache ('m06-v2-checkout-'+$ExpectedFingerprint+'.json')))) 'LOCAL_HISTORIC_LEDGER_RECONCILE_FIRST'
   $names=@{client='g6-e2e-60bc319d@komerce.test';relay='e2emt4sbc7iea41-collect-9249@komerce.test';admin='admin@komerce.km';hub='e2e.chromium.hub@recette.komerce.invalid';director='e2e-hub-director@komerce.test';forwarder='e2e-agent-transitaire@komerce.test'}
   $entries=@(Get-ChildItem -LiteralPath (Split-Path $vault) -Filter '*.xml'|ForEach-Object {$a=Import-Clixml -LiteralPath $_.FullName;if($a -is [PSCredential]){$a}})
   $accounts=@{}
   foreach($key in $names.Keys){$m=@($entries|Where-Object {$_.UserName -ceq $names[$key]});Require ($m.Count -eq 1) ('LOCAL_ACCOUNT_MISSING_'+$key.ToUpperInvariant());$accounts[$key]=@{email=$m[0].UserName;password=$m[0].GetNetworkCredential().Password}}
   $psi.EnvironmentVariables['KOMERCE_RECIPE_ACCOUNTS']=ConvertTo-Json -Compress -Depth 4 -InputObject $accounts
   $psi.EnvironmentVariables['KOMERCE_RECIPE_CACHE']=$cache
   $psi.EnvironmentVariables['KOMERCE_RECIPE_CHROME']=$chrome
   if($Command -ceq 'batch' -and $Scenario -cmatch '^(all|sweep|retry|dry-run|M06-C04-KM|M06-contract-KM|N(26a|27|38)-(KM|CM|CG)|(local-stock|M02|N31|N09)(-(KM|CM|CG))?)$'){
    $launcher=Join-Path $serviceHome 'Komerce-Service-Local.ps1'
   $vv=Invoke-RestMethod 'http://127.0.0.1:3917/health/version' -TimeoutSec 5
   Require ($vv.commit -ceq $ExpectedSha) 'LOCAL_RUNTIME_SHA_DRIFT'
   if($vv.flags.local_recipe_configured -eq $true){
    $scopeMatches=[regex]::Matches([IO.File]::ReadAllText($launcher),'(?m)^\s*\$psi\.EnvironmentVariables\[''KOMERCE_LOCAL_RECIPE_BUYER_IDS''\]=''([a-f0-9,-]+)''\s*$')
    Require ($scopeMatches.Count -eq 1) 'LOCAL_RECIPE_BUYER_SCOPE_SOURCE_INVALID'
    $ids=@($scopeMatches[0].Groups[1].Value.Split(','))
    Require ($ids.Count -gt 0 -and @($ids|Sort-Object -Unique).Count -eq $ids.Count -and @($ids|Where-Object {$_ -cnotmatch '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'}).Count -eq 0) 'LOCAL_RECIPE_BUYER_SCOPE_INVALID'
    $psi.EnvironmentVariables['KOMERCE_RECIPE_BUYER_IDS']=($ids -join ',')
   }
   $marketVault=@{}
    foreach($entry in $entries){if($entry.UserName -match '@(komerce[.]test|recette[.]komerce[.]invalid)$'){Require (!$marketVault.ContainsKey($entry.UserName)) 'LOCAL_VAULT_DUPLICATE_EMAIL';$marketVault[$entry.UserName]=@{email=$entry.UserName;password=$entry.GetNetworkCredential().Password}}}
    $psi.EnvironmentVariables['KOMERCE_RECIPE_MARKET_VAULT']=ConvertTo-Json -Compress -Depth 4 -InputObject $marketVault
    $marketVault=$null
   }
   $accounts=$null;$entries=$null
  }
  if($Command -in @('audit-v44','audit-guide')){
   $marketVault=@{}
   foreach($entry in (Get-ChildItem -LiteralPath (Split-Path $vault) -Filter '*.xml')){
    $a=Import-Clixml -LiteralPath $entry.FullName
    if($a -is [PSCredential] -and ($a.UserName -ceq 'admin@komerce.km' -or $a.UserName -match '@(komerce[.]test|recette[.]komerce[.]invalid)$')){
     Require (!$marketVault.ContainsKey($a.UserName)) 'LOCAL_VAULT_DUPLICATE_EMAIL'
     $marketVault[$a.UserName]=@{email=$a.UserName;password=$a.GetNetworkCredential().Password}
    }
   }
   $psi.EnvironmentVariables['KOMERCE_RECIPE_MARKET_VAULT']=ConvertTo-Json -Compress -Depth 4 -InputObject $marketVault
   $psi.EnvironmentVariables['KOMERCE_RECIPE_CACHE']=$cache
   $psi.EnvironmentVariables['KOMERCE_RECIPE_CHROME']=$chrome
   $marketVault=$null;$a=$null
  }
  if($Command -ieq 'prepare'){
   Require (!(Test-Path -LiteralPath (Join-Path $cache ('m06-permanent-'+$ExpectedFingerprint)))) 'LOCAL_PERMANENT_JOURNAL_EXISTS_RECONCILE_FIRST'
   Require (!(Test-Path -LiteralPath (Join-Path $cache ('m06-v2-checkout-'+$ExpectedFingerprint+'.json')))) 'LOCAL_EXISTING_V2_LEDGER_RECONCILE_FIRST'
   $asset=Join-Path $PSScriptRoot 'fixtures\m06-product.svg'
   Require (Test-Path -LiteralPath $asset) 'LOCAL_FIXTURE_MEDIA_MISSING'
   $assetHash=(Get-FileHash -LiteralPath $asset -Algorithm SHA256).Hash.ToLowerInvariant()
   $admins=@(Get-ChildItem -LiteralPath (Split-Path $vault) -Filter '*.xml'|ForEach-Object {$a=Import-Clixml -LiteralPath $_.FullName;if($a -is [PSCredential] -and $a.UserName -ieq 'admin@komerce.km'){$a}})
   Require ($admins.Count -eq 1) 'LOCAL_ADMIN_VAULT_MISMATCH'
   Invoke-Item -LiteralPath $asset
   Write-Host 'Revue visuelle unique : illustration SYNTHETIQUE M06. Verifiez que le dessin ne contient aucun texte visible.'
   Write-Host 'Cette confirmation sera enregistree via le compte admin local, sans appel fournisseur.'
   $confirm=Read-Host 'Si vous avez inspecte et confirme aucun texte, tapez REVUE M06'
   Require ($confirm -ceq 'REVUE M06') 'LOCAL_VISUAL_REVIEW_CANCELLED'
   Require ((Get-FileHash -LiteralPath $asset -Algorithm SHA256).Hash.ToLowerInvariant() -ceq $assetHash) 'LOCAL_FIXTURE_MEDIA_CHANGED'
   $psi.EnvironmentVariables['KOMERCE_RECIPE_HUMAN_REVIEW']='M06-NONE'
   $psi.EnvironmentVariables['KOMERCE_RECIPE_REVIEWED_ASSET_SHA']=$assetHash
   $psi.EnvironmentVariables['KOMERCE_RECIPE_ADMIN_PASSWORD']=$admins[0].GetNetworkCredential().Password
   $psi.EnvironmentVariables['KOMERCE_RECIPE_CACHE']=$cache
  }
 }
 $proc=[Diagnostics.Process]::Start($psi)
 if($Command -in @('test','resume','retest','batch','audit-v44','audit-guide')){$proc.WaitForExit()}elseif(!$proc.WaitForExit(120000)){$proc.Kill();$proc.WaitForExit();throw 'LOCAL_READ_ONLY_TIMEOUT'}
 Write-Host ('[RUNNER EXIT] '+$proc.ExitCode)
 exit $proc.ExitCode
}catch{
 $ex=$_.Exception;$message=$ex.Message;$rawMessage=$message
 $preHints=@{
  'LOCAL_P16_ECO_OPEN_NEEDS_RESUME_SCOPE_KM'='PRECONDITION : -EcoOpenProof exige -Scope P16.4-ECO -Market KM -Mode resume, sans -Guided ni -ErgoReview.'
  'LOCAL_P16_ECO_OPEN_NEEDS_POLICY_FILE'='PRECONDITION : -EcoPolicyFile absent ou illisible (fichier proprietaire des parametres de politique requis pour ECO.08 XR).'
  'LOCAL_P16_ECO_OPEN_NEEDS_INTERACTIVE_CONSOLE'='PRECONDITION : console non interactive (entree redirigee) ; relancer depuis une fenetre PowerShell ouverte par l operateur.'
  'LOCAL_P16_GUIDED_REQUIRES_KM_ECO_RESUME_CONSOLE'='PRECONDITION : mode guide = KM, Scope P16.4-ECO, Mode resume et console interactive.'
  'LOCAL_P16_POLICY_FILE_UNREADABLE'='PRECONDITION : -EcoPolicyFile introuvable.'
  'LOCAL_P16_ERGO_REVIEW_READONLY_ONLY'='PRECONDITION : -ErgoReview est en lecture seule (Mode readback, aucune autorisation d ecriture, pas de -Guided).'
 }
 if($message -notmatch '^LOCAL_[A-Z0-9_]+$'){$message='LOCAL_WRAPPER_FAILED'
  $ii=$_.InvocationInfo
  Write-Host ('[CAUSE] exception='+$ex.GetType().FullName+' | message='+$rawMessage+' | errorId='+$_.FullyQualifiedErrorId+' | categorie='+$_.CategoryInfo.Category+' | code=0x'+('{0:X}' -f $ex.HResult)) -ForegroundColor Red
  if($ii){Write-Host ('[CAUSE] position='+$ii.ScriptName+':'+$ii.ScriptLineNumber+' | commande='+$ii.MyCommand+' | ligne='+([string]$ii.Line).Trim()) -ForegroundColor Red}
  if($_.ScriptStackTrace){Write-Host ('[CAUSE] pile='+(($_.ScriptStackTrace -split "`n"|Select-Object -First 4) -join ' <- ')) -ForegroundColor Red}
  if($ex.InnerException){Write-Host ('[CAUSE] interne='+$ex.InnerException.GetType().FullName+' : '+$ex.InnerException.Message) -ForegroundColor Red}
 }elseif($preHints.ContainsKey($message)){Write-Host ('[CAUSE] '+$preHints[$message]) -ForegroundColor Red}
 Write-Host ('[ROUGE] '+$message) -ForegroundColor Red
 exit 1
}finally{
 if($proc){$proc.Dispose()}
 if($psi){$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_PG_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ADMIN_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_CLIENT_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ACCOUNTS');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_MARKET_VAULT')}
 if($lock){$lock.Dispose()}
 $cred=$null
}
