[CmdletBinding()]
param(
 [ValidateSet('P16.2','P16.3','P16.4','P16.5','P16.6','P16.7','all')][string]$Step='all',
 [ValidateRange(0,120)][int]$Pause=0,
 [switch]$Replay,
 [ValidateSet('','STR')][string]$FallbackCenter='',
 [ValidateRange(0,2000)][int]$SlowMo=250
)
$ErrorActionPreference='Stop'
# --- cible P16 (ecritures autorisees) et cible M06 (protegee) ---
$T=@{Port=3918;Db='komerce_p16_test';Fp='98a8c5e2275eac33e0bf4874';Sha='efd5d4f298b4ef7593257208ce7e62ecbb631896'}
$M06=@{Port=3917;Db='komerce_m06_test';Fp='f107c254bc3f57ba1c07e2eb'}
$root='D:\Komerce\Recette'
$runtime=Join-Path $root 'komerce-runtime-p16-efd5d4f29'
$node=Join-Path $root 'runtime\node.exe'
$chrome=Join-Path $root 'chromium\chromium-1194\chrome-win\chrome.exe'
$cache=Join-Path $root 'cache'
$vault=Join-Path $env:LOCALAPPDATA 'Komerce\Recette\coffre\postgres.xml'
$m06Journal=Join-Path $cache ('m06-permanent-'+$M06.Fp)
function Require($ok,[string]$code){if(!$ok){throw $code}}
function Digest{if(Test-Path -LiteralPath $m06Journal){((Get-ChildItem -LiteralPath $m06Journal -File -Filter '*.json'|Sort-Object Name|ForEach-Object{$_.Name+':'+(Get-FileHash -LiteralPath $_.FullName).Hash}) -join ';')}else{'ABSENT'}}
# --- sous-lots (P16.3 -> P16.7 : squelette, NOT_BUILT) ---
$lots=[ordered]@{
 'P16.2'=@{Title='Centres, familles, ressources, postes, responsables';Built=$true}
 'P16.3'=@{Title='Budgets, engagements, depenses reelles';Built=$true}
 'P16.4'=@{Title='Impact economique, rentabilite, consolidation';Built=$true}
 'P16.5'=@{Title='Equipes, relais, prestataires, delegations';Built=$true}
 'P16.6'=@{Title='Cloisonnement Groupe/KM/CM/CG';Built=$true}
 'P16.7'=@{Title='Consolidation des preuves et reprise permanente';Built=$true}
}
$selected=if($Step -ceq 'all'){@($lots.Keys)}else{@($Step)}
foreach($k in $selected){if(!$lots[$k].Built){Write-Host ('[NOT_BUILT] '+$k+' '+$lots[$k].Title) -ForegroundColor Yellow}}
if(@($selected|Where-Object{$lots[$_].Built}).Count -eq 0){Write-Host '[ROUGE] aucun sous-lot construit dans la selection' -ForegroundColor Red;exit 3}
$psi=$null;$proc=$null;$cred=$null;$before=$null
try{
 Require ($T.Port -ne $M06.Port -and $T.Db -cne $M06.Db -and $T.Fp -cne $M06.Fp) 'LOCAL_P16_TARGET_IS_M06'
 $runner=Join-Path $PSScriptRoot 'Run-P16.cjs';$lotsFile=Join-Path $PSScriptRoot 'Lots-P16.cjs';$guard=Join-Path $PSScriptRoot 'Guard-P16.cjs';$manifest=Join-Path $PSScriptRoot 'manifest.json'
 foreach($p in @($node,$chrome,$vault,$runner,$lotsFile,$guard,$manifest,(Join-Path $runtime 'node_modules\pg\package.json'),(Join-Path $runtime 'node_modules\playwright\package.json'))){Require (Test-Path -LiteralPath $p) 'LOCAL_P16_DEPENDENCY_MISSING'}
 $mf=Get-Content -LiteralPath $manifest -Raw|ConvertFrom-Json
 foreach($f in @('Run-P16.cjs','Guard-P16.cjs','Lots-P16.cjs')){$txt=[IO.File]::ReadAllText((Join-Path $PSScriptRoot $f)).Replace("`r`n","`n");$sh=[Security.Cryptography.SHA256]::Create();try{$hx=([BitConverter]::ToString($sh.ComputeHash([Text.Encoding]::UTF8.GetBytes($txt)))).Replace('-','').ToLowerInvariant()}finally{$sh.Dispose()};Require ($hx -ceq $mf.files.$f) 'LOCAL_P16_RUNNER_HASH_DRIFT'}
 Require (!(Test-Path -LiteralPath (Join-Path $runtime '.env'))) 'LOCAL_P16_RUNTIME_ENV_FILE_PRESENT'
 $head=(& git.exe -C $runtime rev-parse HEAD);Require ($LASTEXITCODE -eq 0 -and $head -ceq $T.Sha) 'LOCAL_P16_RUNTIME_SHA_DRIFT'
 $ls=@(Get-NetTCPConnection -LocalPort $T.Port -State Listen -ErrorAction SilentlyContinue)
 Require ($ls.Count -gt 0 -and @($ls|Where-Object{$_.LocalAddress -ne '127.0.0.1'}).Count -eq 0) 'LOCAL_P16_LISTENER_MISMATCH'
 $base='http://127.0.0.1:'+$T.Port
 $v=Invoke-RestMethod ($base+'/health/version') -TimeoutSec 8;Require ($v.commit -ceq $T.Sha) 'LOCAL_P16_SHA_DRIFT'
 $h=Invoke-RestMethod ($base+'/health') -TimeoutSec 8;$fp=$h.target.db_fingerprint
 if(!$fp){$h=Invoke-RestMethod ($base+'/api/health') -TimeoutSec 8;$fp=$h.target.db_fingerprint}
 Require ($fp -cne $M06.Fp) 'LOCAL_P16_TARGET_IS_M06'
 Require ($fp -ceq $T.Fp) 'LOCAL_P16_FINGERPRINT_DRIFT'
 $cred=Import-Clixml -LiteralPath $vault;Require ($cred -is [PSCredential] -and $cred.UserName -ceq 'postgres') 'LOCAL_VAULT_INVALID'
 $mv=@{}
 foreach($e in (Get-ChildItem -LiteralPath (Split-Path $vault) -Filter '*.xml')){
  $a=Import-Clixml -LiteralPath $e.FullName
  if($a -is [PSCredential] -and ($a.UserName -ceq 'admin@komerce.km' -or $a.UserName -match '@(komerce[.]test|recette[.]komerce[.]invalid)$')){Require (!$mv.ContainsKey($a.UserName)) 'LOCAL_VAULT_DUPLICATE_EMAIL';$mv[$a.UserName]=@{email=$a.UserName;password=$a.GetNetworkCredential().Password}}
 }
 $before=Digest
 $psi=New-Object Diagnostics.ProcessStartInfo
 $psi.FileName=$node;$psi.WorkingDirectory=$PSScriptRoot;$psi.UseShellExecute=$false
 $psi.EnvironmentVariables.Clear()
 foreach($n in @('SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','COMSPEC','PATHEXT','SystemDrive','USERNAME','HOMEDRIVE','HOMEPATH','ProgramData')){$x=[Environment]::GetEnvironmentVariable($n);if($x){$psi.EnvironmentVariables[$n]=$x}}
 $psi.EnvironmentVariables['PATH']=(Split-Path $node)+';'+$env:SystemRoot+'\System32;'+$env:SystemRoot
 $psi.EnvironmentVariables['NODE_ENV']='test';$psi.EnvironmentVariables['KOMERCE_ENV']='test';$psi.EnvironmentVariables['NO_PROXY']='*'
 $psi.EnvironmentVariables['NODE_PATH']=Join-Path $runtime 'node_modules'
 $psi.EnvironmentVariables['KOMERCE_RECIPE_RUNTIME']=$runtime
 $psi.EnvironmentVariables['KOMERCE_RECIPE_SHA']=$T.Sha
 $psi.EnvironmentVariables['KOMERCE_RECIPE_DB_FINGERPRINT']=$T.Fp
 $psi.EnvironmentVariables['KOMERCE_RECIPE_PG_PASSWORD']=$cred.GetNetworkCredential().Password
 $psi.EnvironmentVariables['KOMERCE_RECIPE_MARKET_VAULT']=ConvertTo-Json -Compress -Depth 4 -InputObject $mv
 $psi.EnvironmentVariables['KOMERCE_RECIPE_CACHE']=$cache
 $psi.EnvironmentVariables['KOMERCE_RECIPE_CHROME']=$chrome
 $psi.EnvironmentVariables['KOMERCE_P16_STEPS']=(@($selected|Where-Object{$lots[$_].Built}) -join ',')
 $psi.EnvironmentVariables['KOMERCE_P16_PAUSE']=[string]$Pause
 $psi.EnvironmentVariables['KOMERCE_P16_SLOWMO']=[string]$SlowMo
 $psi.EnvironmentVariables['KOMERCE_P16_REPLAY']=$(if($Replay){'1'}else{'0'})
 $psi.EnvironmentVariables['KOMERCE_P16_FALLBACK_CENTER']=$FallbackCenter
 $psi.Arguments='--require "'+$guard+'" "'+$runner+'"'
 $mv=$null;$a=$null
 Write-Host ('[ACQUIS] P16.1 Infrastructure locale isolee - HTTP '+$T.Port+' / '+$T.Db+' / empreinte '+$T.Fp+' (M06 exclu)') -ForegroundColor Green
 $proc=[Diagnostics.Process]::Start($psi);$proc.WaitForExit();$code=$proc.ExitCode
 Require ((Digest) -ceq $before) 'LOCAL_P16_M06_JOURNAL_CHANGED'
 foreach($k in $selected){if(!$lots[$k].Built){Write-Host ('[NOT_BUILT] '+$k) -ForegroundColor Yellow}}
 Write-Host ('[RUNNER EXIT] '+$code)
 exit $code
}catch{
 $m=$_.Exception.Message;if($m -notmatch '^LOCAL_[A-Z0-9_]+$'){$m='LOCAL_P16_WRAPPER_FAILED'}
 Write-Host ('[ROUGE] '+$m) -ForegroundColor Red;exit 1
}finally{
 if($proc){$proc.Dispose()}
 if($psi){foreach($n in @('KOMERCE_RECIPE_PG_PASSWORD','KOMERCE_RECIPE_MARKET_VAULT')){$psi.EnvironmentVariables.Remove($n)}}
 $cred=$null
}
