# Recette guidee C04 / M06 - installation verifiee et lancement (P16 local uniquement).
# Usage : Komerce-C04.ps1                          lance ou reprend le guide
#         Komerce-C04.ps1 -ActiverPreuves          autorise le stockage LOCAL des preuves fictives (serveur P16), avec sauvegarde
#         Komerce-C04.ps1 -DesactiverPreuves       restaure le superviseur d'origine
param([switch]$ActiverPreuves,[switch]$DesactiverPreuves,[string]$Racine='D:\Komerce\Recette',[string]$Superviseur='',[switch]$TestSansRedemarrage)
$ErrorActionPreference='Stop'
function Require($ok,[string]$code){if(!$ok){throw $code}}
$here=$PSScriptRoot
$home2=Join-Path $Racine 'c04-guide'
$files=@('model.cjs','oracles.cjs','prepare.cjs','server.cjs','proof-transport.cjs','ui.html','Komerce-C04.ps1')
$task='Komerce-V44-Recette-P16'
$marker=Join-Path $Racine 'cache\c04-proof-transport.json'
if(!$Superviseur){$Superviseur=Join-Path $env:LOCALAPPDATA 'Komerce\Recette\service-p16\Komerce-Service-P16.ps1'}
$backup=$Superviseur+'.avant-c04'

function Install-Files{
 $list=Join-Path $here 'SHA256SUMS'
 Require (Test-Path -LiteralPath $list) 'C04_EMPREINTES_ABSENTES'
 $want=@{};foreach($l in Get-Content -LiteralPath $list){if($l -match '^([a-f0-9]{64})  ([A-Za-z0-9._-]+)$'){$want[$Matches[2]]=$Matches[1]}}
 foreach($f in $files){$p=Join-Path $here $f;Require ((Test-Path -LiteralPath $p) -and $want[$f] -and (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower() -ceq $want[$f]) ('C04_FICHIER_ALTERE_'+$f)}
 if($here -ine $home2){
  New-Item -ItemType Directory -Force -Path $home2|Out-Null
  foreach($f in ($files+'SHA256SUMS')){Copy-Item -LiteralPath (Join-Path $here $f) -Destination (Join-Path $home2 $f) -Force}
 }
 Write-Host '[OK] Fichiers du guide verifies.' -ForegroundColor Green
}
function Get-Listener{@(Get-NetTCPConnection -LocalPort 3918 -State Listen -ErrorAction SilentlyContinue)}
function Test-Health{try{$r=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3918/health/version' -TimeoutSec 4;$r.StatusCode -eq 200}catch{$false}}
function Restart-P16{
 if($TestSansRedemarrage){return $true}
 Require (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) 'C04_TACHE_P16_ABSENTE'
 Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
 foreach($l in Get-Listener){Require ($l.LocalAddress -eq '127.0.0.1') 'C04_ECOUTE_P16_INATTENDUE';$q=Get-Process -Id $l.OwningProcess;Require ($q.ProcessName -eq 'node') 'C04_PROCESSUS_P16_INATTENDU';Stop-Process -Id $q.Id -Force}
 Start-Sleep -Seconds 3;Start-ScheduledTask -TaskName $task
 $end=(Get-Date).AddSeconds(150);while((Get-Date) -lt $end){Start-Sleep -Seconds 3;if(Test-Health){return $true}}
 return $false
}
function Test-Marker{if(!(Test-Path -LiteralPath $marker)){return $false};$m=Get-Content -LiteralPath $marker -Raw|ConvertFrom-Json;[bool](Get-Process -Id $m.pid -ErrorAction SilentlyContinue)}
function Add-ProofEnv([string]$text){
 # Les 3 variables sont posees juste apres DISABLE_RATE_LIMIT, avec la meme syntaxe.
 $rx='(?<pre>[^;\r\n{,(]*(?:\([^;\r\n{,]*?)?)DISABLE_RATE_LIMIT(?<mid>[''"\]]*\s*[=,]\s*)(?<q>[''"]?)1\k<q>(?<post>[''")]*)'
 $m=[regex]::Matches($text,$rx);Require ($m.Count -eq 1) 'C04_SUPERVISEUR_NON_RECONNU'
 $m=$m[0];$pre=$m.Groups['pre'].Value.TrimStart();$mid=$m.Groups['mid'].Value;$post=$m.Groups['post'].Value
 $transport=(Join-Path $home2 'proof-transport.cjs').Replace('\','/');$mark=$marker.Replace('\','/')
 Require ($transport -notmatch "[\s']") 'C04_CHEMIN_AVEC_ESPACE'
 $add='';foreach($kv in @(@('IMAGEKIT_PRIVATE_KEY','LOCAL-RECIPE-NO-NETWORK'),@('NODE_OPTIONS',('--require='+$transport)),@('KOMERCE_C04_TRANSPORT_MARKER',$mark))){$add+=';'+$pre+$kv[0]+$mid+"'"+$kv[1]+"'"+$post}
 $text.Substring(0,$m.Index+$m.Length)+$add+$text.Substring($m.Index+$m.Length)
}
function Read-Script($p){$b=[IO.File]::ReadAllBytes($p);$bom=$b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF;@{text=[Text.Encoding]::UTF8.GetString($b,$(if($bom){3}else{0}),$b.Length-$(if($bom){3}else{0}));bom=$bom}}
function Enable-Proofs{
 Require (Test-Path -LiteralPath $Superviseur) 'C04_SUPERVISEUR_ABSENT'
 $s=Read-Script $Superviseur
 if($s.text.Contains('KOMERCE_C04_TRANSPORT_MARKER')){Write-Host '[OK] Preuves locales deja autorisees dans le superviseur.';if(!(Test-Marker)){Require (Restart-P16) 'C04_P16_NE_REDEMARRE_PAS'};return}
 Require (!$s.text.Contains('NODE_OPTIONS') -and !$s.text.Contains('IMAGEKIT_PRIVATE_KEY')) 'C04_SUPERVISEUR_DEJA_PERSONNALISE'
 $new=Add-ProofEnv $s.text
 $errs=$null;[void][Management.Automation.Language.Parser]::ParseInput($new,[ref]$null,[ref]$errs);Require (!$errs -or $errs.Count -eq 0) 'C04_SUPERVISEUR_SYNTAXE'
 Copy-Item -LiteralPath $Superviseur -Destination $backup -Force
 [IO.File]::WriteAllText($Superviseur,$new,(New-Object Text.UTF8Encoding($s.bom)))
 Remove-Item -LiteralPath $marker -ErrorAction SilentlyContinue
 $ok=Restart-P16;if($ok -and !$TestSansRedemarrage){Start-Sleep -Seconds 2;$ok=Test-Marker}
 if(!$ok){Copy-Item -LiteralPath $backup -Destination $Superviseur -Force;[void](Restart-P16);throw 'C04_ACTIVATION_ANNULEE_SUPERVISEUR_RESTAURE'}
 Write-Host '[OK] Preuves fictives stockees localement. Sauvegarde du superviseur conservee.' -ForegroundColor Green
}
function Start-Guide{
 $node=Join-Path $Racine 'runtime\node.exe';$chrome=Join-Path $Racine 'chromium\chromium-1194\chrome-win\chrome.exe';$rt=Join-Path $Racine 'komerce-runtime-p16-efd5d4f29'
 $safe=Join-Path $env:LOCALAPPDATA 'Komerce\Recette\coffre'
 foreach($p in @($node,$chrome,(Join-Path $safe 'postgres.xml'),(Join-Path $rt 'node_modules\pg\package.json'),(Join-Path $rt 'node_modules\playwright\package.json'))){Require (Test-Path -LiteralPath $p) ('C04_ABSENT '+$p)}
 $l=Get-Listener;Require ($l.Count -gt 0 -and @($l|Where-Object{$_.LocalAddress -ne '127.0.0.1'}).Count -eq 0) 'C04_SERVEUR_P16_ARRETE'
 $cred=Import-Clixml -LiteralPath (Join-Path $safe 'postgres.xml');Require ($cred -is [PSCredential] -and $cred.UserName -ceq 'postgres') 'C04_COFFRE_INVALIDE'
 $mv=@{};foreach($e in (Get-ChildItem -LiteralPath $safe -Filter '*.xml')){$a=Import-Clixml -LiteralPath $e.FullName;if($a -is [PSCredential] -and ($a.UserName -ceq 'admin@komerce.km' -or $a.UserName -match '@(komerce[.]test|recette[.]komerce[.]invalid)$')){$mv[$a.UserName]=@{email=$a.UserName;password=$a.GetNetworkCredential().Password}}}
 $psi=New-Object Diagnostics.ProcessStartInfo;$psi.FileName=$node;$psi.Arguments='"'+(Join-Path $home2 'server.cjs')+'"';$psi.WorkingDirectory=$rt;$psi.UseShellExecute=$false
 $psi.EnvironmentVariables.Clear()
 foreach($n in @('SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','COMSPEC','PATHEXT','SystemDrive','USERNAME','HOMEDRIVE','HOMEPATH','ProgramData')){$x=[Environment]::GetEnvironmentVariable($n);if($x){$psi.EnvironmentVariables[$n]=$x}}
 $e=$psi.EnvironmentVariables;$e['PATH']=(Split-Path $node)+';'+$env:SystemRoot+'\System32';$e['NODE_ENV']='test';$e['KOMERCE_ENV']='test';$e['NO_PROXY']='*'
 $e['KOMERCE_RECIPE_RUNTIME']=$rt;$e['KOMERCE_RECIPE_CACHE']=Join-Path $Racine 'cache';$e['KOMERCE_RECIPE_CHROME']=$chrome;$e['KOMERCE_RECIPE_DB_FINGERPRINT']='98a8c5e2275eac33e0bf4874'
 $e['KOMERCE_RECIPE_PG_PASSWORD']=$cred.GetNetworkCredential().Password;$e['KOMERCE_RECIPE_MARKET_VAULT']=ConvertTo-Json -Compress -Depth 4 -InputObject $mv;$e['KOMERCE_C04_TRANSPORT_MARKER']=$marker
 $p=[Diagnostics.Process]::Start($psi);$psi.EnvironmentVariables.Clear();$cred=$null;$mv=$null
 Write-Host 'Gardez cette fenetre ouverte. Fermez le guide pour terminer ; la meme commande reprend ou vous en etiez.'
 $p.WaitForExit();exit $p.ExitCode
}
try{
 Install-Files
 if($DesactiverPreuves){Require (Test-Path -LiteralPath $backup) 'C04_SAUVEGARDE_ABSENTE';Copy-Item -LiteralPath $backup -Destination $Superviseur -Force;Require (Restart-P16) 'C04_P16_NE_REDEMARRE_PAS';Write-Host '[OK] Superviseur restaure.';exit 0}
 if($ActiverPreuves){Enable-Proofs}
 if($TestSansRedemarrage){exit 0}
 Start-Guide
}catch{Write-Host ('[BLOQUE] '+$_.Exception.Message) -ForegroundColor Red;exit 1}
