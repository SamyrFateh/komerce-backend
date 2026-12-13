[CmdletBinding()]
param(
 [Parameter(Mandatory=$true,Position=0)][ValidateSet('plan','status','diagnose','prepare','refresh','test','resume','retest','inspect-pickup','batch','preflight','coverage','audit-v44')][string]$Command,
 [Parameter(Position=1)][string]$Scenario,
 [string]$ExpectedSha,
 [string]$ExpectedFingerprint,
 [string]$ExpectedRunnerSha,
 [switch]$VerifiedKomboxFix,
 [switch]$VerifiedHistoricalPurchaseFix
)
$ErrorActionPreference='Stop'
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
$lock=$null;$cred=$null;$proc=$null;$psi=$null;$overlayBackups=@{}
try{
 foreach($p in @($node,$cli,$runnerGuard)){Require (Test-Path -LiteralPath $p) 'LOCAL_RUNNER_FILE_MISSING'}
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
  if($Command -eq 'audit-v44'){Require ($Scenario -ceq 'all') 'LOCAL_AUDIT_SCOPE_INVALID';$psi.Arguments+=' all'}elseif($Command -eq 'preflight'){Require ($Scenario -ceq 'all') 'LOCAL_PREFLIGHT_SCOPE_INVALID';$psi.Arguments+=' all'}elseif($Command -eq 'batch'){Require ($Scenario -cmatch '^(all|sweep|retry|dry-run|M06-C04-KM|M06-C04-resume-KM|M06-contract-KM|N(26a|27|38)-(KM|CM|CG)|(storefront|local-stock|M02|N31|N09|N01|N02|N05)(-(KM|CM|CG))?)$') 'LOCAL_BATCH_UNKNOWN';$psi.Arguments+=' '+$Scenario}elseif($Command -in @('diagnose','prepare','refresh','test','resume','retest','inspect-pickup')){Require ($Scenario -ceq 'M06') 'LOCAL_DIAGNOSTIC_PROFILE_REQUIRED';$psi.Arguments+=' M06'}else{Require (!$Scenario) 'LOCAL_STATUS_ARGUMENT_INVALID'}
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
  if($Command -in @('inspect-pickup','refresh')){$psi.EnvironmentVariables['KOMERCE_RECIPE_CACHE']=$cache}
  if($Command -in @('test','resume','retest','batch')){
   Require (!(Test-Path -LiteralPath (Join-Path $cache ('m06-v2-checkout-'+$ExpectedFingerprint+'.json')))) 'LOCAL_HISTORIC_LEDGER_RECONCILE_FIRST'
   $names=@{client='g6-e2e-60bc319d@komerce.test';relay='e2emt4sbc7iea41-collect-9249@komerce.test';admin='admin@komerce.km';hub='e2e.chromium.hub@recette.komerce.invalid';director='e2e-hub-director@komerce.test';forwarder='e2e-agent-transitaire@komerce.test'}
   $entries=@(Get-ChildItem -LiteralPath (Split-Path $vault) -Filter '*.xml'|ForEach-Object {$a=Import-Clixml -LiteralPath $_.FullName;if($a -is [PSCredential]){$a}})
   $accounts=@{}
   foreach($key in $names.Keys){$m=@($entries|Where-Object {$_.UserName -ceq $names[$key]});Require ($m.Count -eq 1) ('LOCAL_ACCOUNT_MISSING_'+$key.ToUpperInvariant());$accounts[$key]=@{email=$m[0].UserName;password=$m[0].GetNetworkCredential().Password}}
   $psi.EnvironmentVariables['KOMERCE_RECIPE_ACCOUNTS']=ConvertTo-Json -Compress -Depth 4 -InputObject $accounts
   $psi.EnvironmentVariables['KOMERCE_RECIPE_CACHE']=$cache
   $psi.EnvironmentVariables['KOMERCE_RECIPE_CHROME']=$chrome
   if($Command -ceq 'batch' -and $Scenario -cmatch '^(all|sweep|retry|dry-run|M06-C04-KM|M06-C04-resume-KM|M06-contract-KM|N(26a|27|38)-(KM|CM|CG)|(local-stock|M02|N31|N09)(-(KM|CM|CG))?)$'){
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
  if($Command -ceq 'audit-v44'){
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
 if($VerifiedHistoricalPurchaseFix){
  Require ($Command -ceq 'resume' -and $Scenario -ceq 'M06' -and !$VerifiedKomboxFix) 'LOCAL_HISTORICAL_WRITER_OVERLAY_SCOPE'
  $rel='public/dashboards/v43/hub/hub-writer.js'
  $target=Join-Path $runtime $rel
  $baseBlob=& git.exe -C $runtime rev-parse ("${ExpectedSha}:"+$rel)
  Require ($LASTEXITCODE -eq 0 -and $baseBlob -cmatch '^[a-f0-9]{40}
 # The original runtime SHA and database fingerprint are not changed.
 if($VerifiedKomboxFix){
  Require ($Command -ceq 'batch' -and $Scenario -ceq 'M06-C04-resume-KM') 'LOCAL_KOMBOX_OVERLAY_SCOPE'
  $runnerRoot=& git.exe -C $PSScriptRoot rev-parse --show-toplevel
  Require ($LASTEXITCODE -eq 0) 'LOCAL_RUNNER_ROOT_REQUIRED'
  $rels=@('public/dashboards/v42/v42-adapter.js','public/dashboards/v43/hub/v42-adapter.js')
  $oldBlob='71a190328dc487adda5ff561cbb09cb9f284309c'
  $newBlob='ccaf80fad4b568ae3b67d7d8d1bb4dcdc579886d'
  $updates=@{}
  foreach($rel in $rels){
   $target=Join-Path $runtime $rel
   $source=Join-Path $runnerRoot $rel
   $baseBlob=& git.exe -C $runtime rev-parse ("${ExpectedSha}:"+$rel)
   Require ($LASTEXITCODE -eq 0 -and $baseBlob -ceq $oldBlob) 'LOCAL_KOMBOX_OVERLAY_BASE_MISMATCH'
   $sourceBlob=& git.exe -C $runnerRoot rev-parse ("HEAD:"+$rel)
   Require ($LASTEXITCODE -eq 0 -and $sourceBlob -ceq $newBlob) 'LOCAL_KOMBOX_OVERLAY_SOURCE_MISMATCH'
   $originalBlob=& git.exe -C $runtime hash-object ("--path="+$rel) $target
   Require ($LASTEXITCODE -eq 0 -and $originalBlob -ceq $oldBlob) 'LOCAL_KOMBOX_OVERLAY_BASE_DIRTY'
   $candidateBlob=& git.exe -C $runnerRoot hash-object ("--path="+$rel) $source
   Require ($LASTEXITCODE -eq 0 -and $candidateBlob -ceq $newBlob) 'LOCAL_KOMBOX_OVERLAY_SOURCE_DIRTY'
   $updates[$target]=[IO.File]::ReadAllBytes($source)
  }
  # Transplant only the reviewed QR guard, not a different release's whole bridge.
  $qrRel='public/dashboards/v44/bridge/hub.js'
  $qrTarget=Join-Path $runtime $qrRel
  $qrSource=Join-Path $runnerRoot $qrRel
  $qrBase=& git.exe -C $runtime rev-parse ("${ExpectedSha}:"+$qrRel)
  Require ($LASTEXITCODE -eq 0 -and $qrBase -cmatch '^[a-f0-9]{40}$') 'LOCAL_KOMBOX_QR_BASE_REQUIRED'
  $qrCurrent=& git.exe -C $runtime hash-object ("--path="+$qrRel) $qrTarget
  Require ($LASTEXITCODE -eq 0 -and $qrCurrent -ceq $qrBase) 'LOCAL_KOMBOX_QR_BASE_DIRTY'
  $qrSourceBlob=& git.exe -C $runnerRoot hash-object ("--path="+$qrRel) $qrSource
  Require ($LASTEXITCODE -eq 0 -and $qrSourceBlob -ceq '2f4b4b97fff633146b3ebbb983c13140dec303bb') 'LOCAL_KOMBOX_QR_SOURCE_DRIFT'
  $qrSourceText=[IO.File]::ReadAllText($qrSource)
  $qrPatch=[regex]::Matches($qrSourceText,'(?ms)^    // BEGIN live QR preview guard:.*?^    // END live QR preview guard\r?\n')
  Require ($qrPatch.Count -eq 1) 'LOCAL_KOMBOX_QR_PATCH_DRIFT'
  $qrText=[IO.File]::ReadAllText($qrTarget)
  Require (!$qrText.Contains('// BEGIN live QR preview guard:')) 'LOCAL_KOMBOX_QR_ALREADY_PATCHED'
  $qrAnchor='  window.KomerceV44Hub = async function connect() {'
  Require ([regex]::Matches($qrText,[regex]::Escape($qrAnchor)).Count -eq 1) 'LOCAL_KOMBOX_QR_ANCHOR_DRIFT'
  $nl=if($qrText.Contains("`r`n")){"`r`n"}else{"`n"}
  $qrBlock=$qrPatch[0].Value.Replace("`r`n","`n").Replace("`n",$nl)
  $qrUpdated=$qrText.Replace($qrAnchor+$nl,$qrAnchor+$nl+$qrBlock)
  Require ($qrUpdated -cne $qrText) 'LOCAL_KOMBOX_QR_PATCH_NOT_APPLIED'
  $utf8=New-Object System.Text.UTF8Encoding($false)
  $updates[$qrTarget]=$utf8.GetBytes($qrUpdated)
  foreach($target in $updates.Keys){
   $overlayBackups[$target]=[IO.File]::ReadAllBytes($target)
   [IO.File]::WriteAllBytes($target,$updates[$target])
  }
  $overlayHash=(Get-FileHash -LiteralPath (Join-Path $runtime $rels[1]) -Algorithm SHA256).Hash.ToLowerInvariant()
  $psi.EnvironmentVariables['KOMERCE_RECIPE_HUB_OVERLAY_SHA256']=$overlayHash
  $qrHash=(Get-FileHash -LiteralPath $qrTarget -Algorithm SHA256).Hash.ToLowerInvariant()
  $psi.EnvironmentVariables['KOMERCE_RECIPE_HUB_QR_OVERLAY_SHA256']=$qrHash
  Write-Host ('[VERT] Overlay temporaire KOMBOX 9c2a127c + 414ed7ce ; SHA256 '+$overlayHash)
  Write-Host ('[VERT] Correctif QR f012165c ; SHA256 '+$qrHash)
 }
 $proc=[Diagnostics.Process]::Start($psi)
 if($Command -in @('test','resume','retest','batch','audit-v44')){$proc.WaitForExit()}elseif(!$proc.WaitForExit(120000)){$proc.Kill();$proc.WaitForExit();throw 'LOCAL_READ_ONLY_TIMEOUT'}
 Write-Host ('[RUNNER EXIT] '+$proc.ExitCode)
 exit $proc.ExitCode
}catch{
 $message=$_.Exception.Message
 if($message -notmatch '^LOCAL_[A-Z0-9_]+$'){$message='LOCAL_WRAPPER_FAILED'}
 Write-Host ('[ROUGE] '+$message) -ForegroundColor Red
 exit 1
}finally{
 if($proc){$proc.Dispose()}
 if($psi){$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_PG_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ADMIN_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_CLIENT_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ACCOUNTS');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_MARKET_VAULT')}
 foreach($target in $overlayBackups.Keys){[IO.File]::WriteAllBytes($target,$overlayBackups[$target])}
 if($overlayBackups.Count -gt 0){Write-Host '[VERT] Runtime initial restaure ; aucun changement permanent du serveur'}
 if($lock){$lock.Dispose()}
 $cred=$null
}
) 'LOCAL_HISTORICAL_WRITER_BASE_REQUIRED'
  $actualBlob=& git.exe -C $runtime hash-object ("--path="+$rel) $target
  Require ($LASTEXITCODE -eq 0 -and $actualBlob -ceq $baseBlob) 'LOCAL_HISTORICAL_WRITER_BASE_DIRTY'
  $text=[IO.File]::ReadAllText($target)
  $anchor='lines[0].confirmed_quantity!==1'
  Require ([regex]::Matches($text,[regex]::Escape($anchor)).Count -eq 1) 'LOCAL_HISTORICAL_WRITER_ANCHOR_DRIFT'
  $updated=$text.Replace($anchor,'(!Number.isSafeInteger(lines[0].confirmed_quantity)||lines[0].confirmed_quantity<1)')
  $overlayBackups[$target]=[IO.File]::ReadAllBytes($target)
  [IO.File]::WriteAllBytes($target,(New-Object System.Text.UTF8Encoding($false)).GetBytes($updated))
  $writerHash=(Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
  $psi.EnvironmentVariables['KOMERCE_RECIPE_HUB_WRITER_OVERLAY_SHA256']=$writerHash
  Write-Host ('[VERT] Overlay writer achat temporaire ; SHA256 '+$writerHash)
 }
 # An explicit, temporary product overlay for the retained M06 journal only.
 # The original runtime SHA and database fingerprint are not changed.
 if($VerifiedKomboxFix){
  Require ($Command -ceq 'batch' -and $Scenario -ceq 'M06-C04-resume-KM') 'LOCAL_KOMBOX_OVERLAY_SCOPE'
  $runnerRoot=& git.exe -C $PSScriptRoot rev-parse --show-toplevel
  Require ($LASTEXITCODE -eq 0) 'LOCAL_RUNNER_ROOT_REQUIRED'
  $rels=@('public/dashboards/v42/v42-adapter.js','public/dashboards/v43/hub/v42-adapter.js')
  $oldBlob='71a190328dc487adda5ff561cbb09cb9f284309c'
  $newBlob='ccaf80fad4b568ae3b67d7d8d1bb4dcdc579886d'
  $updates=@{}
  foreach($rel in $rels){
   $target=Join-Path $runtime $rel
   $source=Join-Path $runnerRoot $rel
   $baseBlob=& git.exe -C $runtime rev-parse ("${ExpectedSha}:"+$rel)
   Require ($LASTEXITCODE -eq 0 -and $baseBlob -ceq $oldBlob) 'LOCAL_KOMBOX_OVERLAY_BASE_MISMATCH'
   $sourceBlob=& git.exe -C $runnerRoot rev-parse ("HEAD:"+$rel)
   Require ($LASTEXITCODE -eq 0 -and $sourceBlob -ceq $newBlob) 'LOCAL_KOMBOX_OVERLAY_SOURCE_MISMATCH'
   $originalBlob=& git.exe -C $runtime hash-object ("--path="+$rel) $target
   Require ($LASTEXITCODE -eq 0 -and $originalBlob -ceq $oldBlob) 'LOCAL_KOMBOX_OVERLAY_BASE_DIRTY'
   $candidateBlob=& git.exe -C $runnerRoot hash-object ("--path="+$rel) $source
   Require ($LASTEXITCODE -eq 0 -and $candidateBlob -ceq $newBlob) 'LOCAL_KOMBOX_OVERLAY_SOURCE_DIRTY'
   $updates[$target]=[IO.File]::ReadAllBytes($source)
  }
  # Transplant only the reviewed QR guard, not a different release's whole bridge.
  $qrRel='public/dashboards/v44/bridge/hub.js'
  $qrTarget=Join-Path $runtime $qrRel
  $qrSource=Join-Path $runnerRoot $qrRel
  $qrBase=& git.exe -C $runtime rev-parse ("${ExpectedSha}:"+$qrRel)
  Require ($LASTEXITCODE -eq 0 -and $qrBase -cmatch '^[a-f0-9]{40}$') 'LOCAL_KOMBOX_QR_BASE_REQUIRED'
  $qrCurrent=& git.exe -C $runtime hash-object ("--path="+$qrRel) $qrTarget
  Require ($LASTEXITCODE -eq 0 -and $qrCurrent -ceq $qrBase) 'LOCAL_KOMBOX_QR_BASE_DIRTY'
  $qrSourceBlob=& git.exe -C $runnerRoot hash-object ("--path="+$qrRel) $qrSource
  Require ($LASTEXITCODE -eq 0 -and $qrSourceBlob -ceq '2f4b4b97fff633146b3ebbb983c13140dec303bb') 'LOCAL_KOMBOX_QR_SOURCE_DRIFT'
  $qrSourceText=[IO.File]::ReadAllText($qrSource)
  $qrPatch=[regex]::Matches($qrSourceText,'(?ms)^    // BEGIN live QR preview guard:.*?^    // END live QR preview guard\r?\n')
  Require ($qrPatch.Count -eq 1) 'LOCAL_KOMBOX_QR_PATCH_DRIFT'
  $qrText=[IO.File]::ReadAllText($qrTarget)
  Require (!$qrText.Contains('// BEGIN live QR preview guard:')) 'LOCAL_KOMBOX_QR_ALREADY_PATCHED'
  $qrAnchor='  window.KomerceV44Hub = async function connect() {'
  Require ([regex]::Matches($qrText,[regex]::Escape($qrAnchor)).Count -eq 1) 'LOCAL_KOMBOX_QR_ANCHOR_DRIFT'
  $nl=if($qrText.Contains("`r`n")){"`r`n"}else{"`n"}
  $qrBlock=$qrPatch[0].Value.Replace("`r`n","`n").Replace("`n",$nl)
  $qrUpdated=$qrText.Replace($qrAnchor+$nl,$qrAnchor+$nl+$qrBlock)
  Require ($qrUpdated -cne $qrText) 'LOCAL_KOMBOX_QR_PATCH_NOT_APPLIED'
  $utf8=New-Object System.Text.UTF8Encoding($false)
  $updates[$qrTarget]=$utf8.GetBytes($qrUpdated)
  foreach($target in $updates.Keys){
   $overlayBackups[$target]=[IO.File]::ReadAllBytes($target)
   [IO.File]::WriteAllBytes($target,$updates[$target])
  }
  $overlayHash=(Get-FileHash -LiteralPath (Join-Path $runtime $rels[1]) -Algorithm SHA256).Hash.ToLowerInvariant()
  $psi.EnvironmentVariables['KOMERCE_RECIPE_HUB_OVERLAY_SHA256']=$overlayHash
  $qrHash=(Get-FileHash -LiteralPath $qrTarget -Algorithm SHA256).Hash.ToLowerInvariant()
  $psi.EnvironmentVariables['KOMERCE_RECIPE_HUB_QR_OVERLAY_SHA256']=$qrHash
  Write-Host ('[VERT] Overlay temporaire KOMBOX 9c2a127c + 414ed7ce ; SHA256 '+$overlayHash)
  Write-Host ('[VERT] Correctif QR f012165c ; SHA256 '+$qrHash)
 }
 $proc=[Diagnostics.Process]::Start($psi)
 if($Command -in @('test','resume','retest','batch','audit-v44')){$proc.WaitForExit()}elseif(!$proc.WaitForExit(120000)){$proc.Kill();$proc.WaitForExit();throw 'LOCAL_READ_ONLY_TIMEOUT'}
 Write-Host ('[RUNNER EXIT] '+$proc.ExitCode)
 exit $proc.ExitCode
}catch{
 $message=$_.Exception.Message
 if($message -notmatch '^LOCAL_[A-Z0-9_]+$'){$message='LOCAL_WRAPPER_FAILED'}
 Write-Host ('[ROUGE] '+$message) -ForegroundColor Red
 exit 1
}finally{
 if($proc){$proc.Dispose()}
 if($psi){$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_PG_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ADMIN_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_CLIENT_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ACCOUNTS');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_MARKET_VAULT')}
 foreach($target in $overlayBackups.Keys){[IO.File]::WriteAllBytes($target,$overlayBackups[$target])}
 if($overlayBackups.Count -gt 0){Write-Host '[VERT] Runtime initial restaure ; aucun changement permanent du serveur'}
 if($lock){$lock.Dispose()}
 $cred=$null
}
