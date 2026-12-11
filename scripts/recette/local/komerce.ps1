[CmdletBinding()]
param(
 [Parameter(Mandatory=$true,Position=0)][ValidateSet('plan','status','diagnose','prepare','test','resume','retest','inspect-pickup','batch','preflight')][string]$Command,
 [Parameter(Position=1)][string]$Scenario,
 [string]$ExpectedSha,
 [string]$ExpectedFingerprint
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
$lock=$null;$cred=$null;$proc=$null;$psi=$null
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
 $psi.Arguments='--require "'+$runnerGuard+'" "'+$cli+'" '+$Command
 if($Command -ceq 'plan'){
  Require ($Scenario -cmatch '^(M0[1-6]|N(0[1-9]|[1-3][0-9]|40)|all)$') 'LOCAL_SCENARIO_UNKNOWN'
  $psi.Arguments+=' '+$Scenario
 }else{
  if($Command -eq 'preflight'){Require ($Scenario -ceq 'all') 'LOCAL_PREFLIGHT_SCOPE_INVALID';$psi.Arguments+=' all'}elseif($Command -eq 'batch'){Require ($Scenario -cmatch '^(storefront|local-stock|M02|N31|N01|N02|N05)(-(KM|CM|CG))? 'LOCAL_BATCH_UNKNOWN';$psi.Arguments+=' '+$Scenario}elseif($Command -in @('diagnose','prepare','test','resume','retest','inspect-pickup')){Require ($Scenario -ceq 'M06') 'LOCAL_DIAGNOSTIC_PROFILE_REQUIRED';$psi.Arguments+=' M06'}else{Require (!$Scenario) 'LOCAL_STATUS_ARGUMENT_INVALID'}
  Require ($ExpectedSha -cmatch '^[a-f0-9]{40}$' -and $ExpectedFingerprint -cmatch '^[a-f0-9]{24}$') 'LOCAL_EXPLICIT_TARGET_PIN_REQUIRED'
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
   if($Command -ceq 'batch' -and $Scenario -cmatch '^(local-stock|M02|N31)(-(KM|CM|CG))?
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
 if($Command -in @('test','resume','retest','batch')){$proc.WaitForExit()}elseif(!$proc.WaitForExit(120000)){$proc.Kill();$proc.WaitForExit();throw 'LOCAL_READ_ONLY_TIMEOUT'}
 exit $proc.ExitCode
}catch{
 $message=$_.Exception.Message
 if($message -notmatch '^LOCAL_[A-Z0-9_]+$'){$message='LOCAL_WRAPPER_FAILED'}
 Write-Host ('[ROUGE] '+$message) -ForegroundColor Red
 exit 1
}finally{
 if($proc){$proc.Dispose()}
 if($psi){$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_PG_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ADMIN_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_CLIENT_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ACCOUNTS');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_MARKET_VAULT')}
 if($lock){$lock.Dispose()}
 $cred=$null
}
) 'LOCAL_BATCH_UNKNOWN';$psi.Arguments+=' '+$Scenario}elseif($Command -in @('diagnose','prepare','test','resume','retest','inspect-pickup')){Require ($Scenario -ceq 'M06') 'LOCAL_DIAGNOSTIC_PROFILE_REQUIRED';$psi.Arguments+=' M06'}else{Require (!$Scenario) 'LOCAL_STATUS_ARGUMENT_INVALID'}
  Require ($ExpectedSha -cmatch '^[a-f0-9]{40}$' -and $ExpectedFingerprint -cmatch '^[a-f0-9]{24}$') 'LOCAL_EXPLICIT_TARGET_PIN_REQUIRED'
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
   $accounts=$null;$entries=$null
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
 if($Command -in @('test','resume','retest','batch')){$proc.WaitForExit()}elseif(!$proc.WaitForExit(120000)){$proc.Kill();$proc.WaitForExit();throw 'LOCAL_READ_ONLY_TIMEOUT'}
 exit $proc.ExitCode
}catch{
 $message=$_.Exception.Message
 if($message -notmatch '^LOCAL_[A-Z0-9_]+$'){$message='LOCAL_WRAPPER_FAILED'}
 Write-Host ('[ROUGE] '+$message) -ForegroundColor Red
 exit 1
}finally{
 if($proc){$proc.Dispose()}
 if($psi){$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_PG_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ADMIN_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_CLIENT_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ACCOUNTS')}
 if($lock){$lock.Dispose()}
 $cred=$null
}
){
    $marketVault=@{}
    foreach($entry in $entries){if($entry.UserName -match '@'){Require (!$marketVault.ContainsKey($entry.UserName)) 'LOCAL_VAULT_DUPLICATE_EMAIL';$marketVault[$entry.UserName]=@{email=$entry.UserName;password=$entry.GetNetworkCredential().Password}}}
    $psi.EnvironmentVariables['KOMERCE_RECIPE_MARKET_VAULT']=ConvertTo-Json -Compress -Depth 4 -InputObject $marketVault
    $marketVault=$null
   }
   $accounts=$null;$entries=$null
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
 if($Command -in @('test','resume','retest','batch')){$proc.WaitForExit()}elseif(!$proc.WaitForExit(120000)){$proc.Kill();$proc.WaitForExit();throw 'LOCAL_READ_ONLY_TIMEOUT'}
 exit $proc.ExitCode
}catch{
 $message=$_.Exception.Message
 if($message -notmatch '^LOCAL_[A-Z0-9_]+$'){$message='LOCAL_WRAPPER_FAILED'}
 Write-Host ('[ROUGE] '+$message) -ForegroundColor Red
 exit 1
}finally{
 if($proc){$proc.Dispose()}
 if($psi){$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_PG_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ADMIN_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_CLIENT_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ACCOUNTS')}
 if($lock){$lock.Dispose()}
 $cred=$null
}
) 'LOCAL_BATCH_UNKNOWN';$psi.Arguments+=' '+$Scenario}elseif($Command -in @('diagnose','prepare','test','resume','retest','inspect-pickup')){Require ($Scenario -ceq 'M06') 'LOCAL_DIAGNOSTIC_PROFILE_REQUIRED';$psi.Arguments+=' M06'}else{Require (!$Scenario) 'LOCAL_STATUS_ARGUMENT_INVALID'}
  Require ($ExpectedSha -cmatch '^[a-f0-9]{40}$' -and $ExpectedFingerprint -cmatch '^[a-f0-9]{24}$') 'LOCAL_EXPLICIT_TARGET_PIN_REQUIRED'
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
   $accounts=$null;$entries=$null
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
 if($Command -in @('test','resume','retest','batch')){$proc.WaitForExit()}elseif(!$proc.WaitForExit(120000)){$proc.Kill();$proc.WaitForExit();throw 'LOCAL_READ_ONLY_TIMEOUT'}
 exit $proc.ExitCode
}catch{
 $message=$_.Exception.Message
 if($message -notmatch '^LOCAL_[A-Z0-9_]+$'){$message='LOCAL_WRAPPER_FAILED'}
 Write-Host ('[ROUGE] '+$message) -ForegroundColor Red
 exit 1
}finally{
 if($proc){$proc.Dispose()}
 if($psi){$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_PG_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ADMIN_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_CLIENT_PASSWORD');$psi.EnvironmentVariables.Remove('KOMERCE_RECIPE_ACCOUNTS')}
 if($lock){$lock.Dispose()}
 $cred=$null
}
