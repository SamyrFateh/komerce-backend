# KOMERCE V44 - Certification Chromium locale (P16 uniquement). Un seul fichier, aucune saisie, aucun acces distant.
# Komerce-Certification.ps1                      reprend la campagne au premier controle non valide
#   -Nouvelle                                    ouvre une nouvelle campagne
#   -Verifier                                    connexions, isolement et responsive seulement (aucun geste metier)
#   -Marches CM,CG   -Circuits LOCAL,IMPORT,MIXED   limite le perimetre
#   -Runtime komerce-runtime-p16-xxxxxxxxx       dossier du serveur P16 s'il a ete mis a jour
#   -Visible                                     montre Chromium
param([switch]$Nouvelle,[switch]$Verifier,[switch]$Visible,[string[]]$Marches=@(),[string[]]$Circuits=@(),[string]$Racine='D:\Komerce\Recette',[string]$Runtime='komerce-runtime-p16-efd5d4f29',[switch]$InstallerSeulement)
$ErrorActionPreference='Stop'
function Require($ok,[string]$code){if(!$ok){throw $code}}
$payload=[ordered]@{
#__PAYLOAD__
}
function Install-Pilot([string]$dir){
 New-Item -ItemType Directory -Force -Path $dir|Out-Null;$sha=[Security.Cryptography.SHA256]::Create()
 foreach($f in $payload.Keys){
  $in=New-Object IO.MemoryStream(,[Convert]::FromBase64String($payload[$f][1]));$gz=New-Object IO.Compression.GZipStream($in,[IO.Compression.CompressionMode]::Decompress);$o=New-Object IO.MemoryStream;$gz.CopyTo($o);$gz.Dispose();$b=$o.ToArray()
  Require ((([BitConverter]::ToString($sha.ComputeHash($b))) -replace '-','').ToLower() -ceq $payload[$f][0]) ('CERT_FICHIER_ALTERE_'+$f)
  [IO.File]::WriteAllBytes((Join-Path $dir $f),$b)
 }
 Write-Host '[OK] Pilote installe et verifie.' -ForegroundColor Green
}
function New-RecipeAccount([string]$safe,[string]$role){
 # Mot de passe aleatoire, chiffre par Windows dans le coffre existant, jamais affiche.
 $file=Join-Path $safe ('certification-'+$role+'.xml');$mail='certification.'+$role+'@recette.komerce.invalid'
 if(!(Test-Path -LiteralPath $file)){$r=New-Object byte[] 24;$g=[Security.Cryptography.RandomNumberGenerator]::Create();$g.GetBytes($r);$s=New-Object Security.SecureString;foreach($c in ('Rk7'+(([BitConverter]::ToString($r)) -replace '-','').ToLower()).ToCharArray()){$s.AppendChar($c)};New-Object Management.Automation.PSCredential($mail,$s)|Export-Clixml -LiteralPath $file}
 $mail
}
function Start-Certification([string]$dir){
 $node=Join-Path $Racine 'runtime\node.exe';$chrome=Join-Path $Racine 'chromium\chromium-1194\chrome-win\chrome.exe';Require ($Runtime -match '^komerce-runtime-p16-[a-f0-9]+$') 'CERT_RUNTIME_NOM';$rt=Join-Path $Racine $Runtime;$safe=Join-Path $env:LOCALAPPDATA 'Komerce\Recette\coffre'
 foreach($p in @($node,$chrome,(Join-Path $safe 'postgres.xml'),(Join-Path $rt 'node_modules\pg\package.json'),(Join-Path $rt 'node_modules\playwright\package.json'))){Require (Test-Path -LiteralPath $p) ('CERT_ABSENT '+$p)}
 $l=@(Get-NetTCPConnection -LocalPort 3918 -State Listen -ErrorAction SilentlyContinue);Require ($l.Count -gt 0 -and @($l|Where-Object{$_.LocalAddress -ne '127.0.0.1'}).Count -eq 0) 'CERT_SERVEUR_P16_ARRETE'
 $finance=New-RecipeAccount $safe 'finance';$sourcing=New-RecipeAccount $safe 'sourcing'
 $cred=Import-Clixml -LiteralPath (Join-Path $safe 'postgres.xml');Require ($cred -is [PSCredential] -and $cred.UserName -ceq 'postgres') 'CERT_COFFRE_INVALIDE'
 $mv=@{};foreach($e in (Get-ChildItem -LiteralPath $safe -Filter '*.xml')){$a=Import-Clixml -LiteralPath $e.FullName;if($a -is [PSCredential] -and ($a.UserName -ceq 'admin@komerce.km' -or $a.UserName -match '@(komerce[.]test|recette[.]komerce[.]invalid)$')){$mv[$a.UserName]=@{email=$a.UserName;password=$a.GetNetworkCredential().Password}}}
 $arg='"'+(Join-Path $dir 'autopilot.cjs')+'"';if($Nouvelle){$arg+=' --nouvelle'};if($Verifier){$arg+=' --verifier'};if($Marches.Count){$arg+=' --marches='+($Marches -join ',')};if($Circuits.Count){$arg+=' --circuits='+($Circuits -join ',')}
 Require ($arg -notmatch '[&|<>^%]') 'CERT_ARGUMENT'
 $psi=New-Object Diagnostics.ProcessStartInfo;$psi.FileName=$node;$psi.Arguments=$arg;$psi.WorkingDirectory=$rt;$psi.UseShellExecute=$false;$psi.EnvironmentVariables.Clear()
 foreach($n in @('SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','COMSPEC','PATHEXT','SystemDrive','USERNAME','HOMEDRIVE','HOMEPATH','ProgramData')){$x=[Environment]::GetEnvironmentVariable($n);if($x){$psi.EnvironmentVariables[$n]=$x}}
 $e=$psi.EnvironmentVariables;$e['PATH']=(Split-Path $node)+';'+$env:SystemRoot+'\System32';$e['NODE_ENV']='test';$e['KOMERCE_ENV']='test';$e['NO_PROXY']='*'
 $e['KOMERCE_RECIPE_RUNTIME']=$rt;$e['KOMERCE_RECIPE_CACHE']=Join-Path $Racine 'cache';$e['KOMERCE_RECIPE_CHROME']=$chrome;$e['KOMERCE_RECIPE_DB_FINGERPRINT']='98a8c5e2275eac33e0bf4874'
 $e['KOMERCE_RECIPE_PG_PASSWORD']=$cred.GetNetworkCredential().Password;$e['KOMERCE_RECIPE_MARKET_VAULT']=ConvertTo-Json -Compress -Depth 4 -InputObject $mv;$e['KOMERCE_C04_TRANSPORT_MARKER']=Join-Path $Racine 'cache\c04-proof-transport.json'
 $e['KOMERCE_CERT_FINANCE']=$finance;$e['KOMERCE_CERT_SOURCING']=$sourcing;if($Visible){$e['KOMERCE_CERT_VISIBLE']='1'}
 [Console]::OutputEncoding=[Text.Encoding]::UTF8
 $p=[Diagnostics.Process]::Start($psi);$psi.EnvironmentVariables.Clear();$cred=$null;$mv=$null
 $p.WaitForExit()
 $h=Get-ChildItem -Path (Join-Path $Racine 'cache\chromium-certification-*\*\exports\*\certification.html') -ErrorAction SilentlyContinue|Sort-Object LastWriteTime|Select-Object -Last 1
 if($p.ExitCode -ne 1 -and $h){Write-Host ('Rapport : '+$h.FullName);Start-Process -FilePath $h.FullName}
 $global:LASTEXITCODE=$p.ExitCode
 if($p.ExitCode -eq 2){Write-Host '[A SUIVRE] Tout n est pas prouve. La meme commande reprend au premier controle non valide.' -ForegroundColor Yellow}elseif($p.ExitCode -eq 0){Write-Host '[OK] Certification complete.' -ForegroundColor Green}
}
try{$dir=Join-Path $Racine 'certification-chromium';Install-Pilot $dir;if(!$InstallerSeulement){Start-Certification $dir}}catch{Write-Host ('[BLOQUE] '+$_.Exception.Message) -ForegroundColor Red}
