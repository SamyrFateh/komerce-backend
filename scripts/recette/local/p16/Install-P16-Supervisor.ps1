[CmdletBinding()]
param(
 [ValidateSet('Status','Install','Run','Uninstall','Stop','Restart')][string]$Action='Status'
)
# Superviseur P16 (reserve R04). Reserve a la cible P16 : refuse toute autre cible. Idempotent. Aucun secret ecrit sur disque :
# le mot de passe PostgreSQL est lu dans le coffre DPAPI de l'utilisateur au moment du demarrage et place uniquement dans l'environnement du processus fils.
# Mecanisme : tache planifiee a l'ouverture de session (pas un service Windows : node.exe ne se declare pas comme service sans enveloppe externe).
$ErrorActionPreference='Stop'
$root='D:\Komerce\Recette'
$node=Join-Path $root 'runtime\node.exe'
$orch=Join-Path (Split-Path $PSScriptRoot) 'orchestrator\orch-cli.cjs'
$tg=(& $node $orch registry P16)|ConvertFrom-Json
$mg=(& $node $orch registry M06)|ConvertFrom-Json
function Require($ok,[string]$code){if(!$ok){throw $code}}
Require ($tg.port -ne $mg.port -and $tg.database -cne $mg.database -and $tg.service -cne $mg.service) 'LOCAL_SUPERVISOR_TARGET_IS_M06'
$name=$tg.service
$runtime=Join-Path $root $tg.runtime
$home1=Join-Path $env:LOCALAPPDATA 'Komerce\Recette\service-p16'
$launchFile=Join-Path $home1 'p16-launch.json'
$vault=Join-Path $env:LOCALAPPDATA 'Komerce\Recette\coffre\postgres.xml'
$pidFile=Join-Path $home1 'p16-child.json'
function Listener{@(Get-NetTCPConnection -LocalPort $tg.port -State Listen -ErrorAction SilentlyContinue)}
function Health{try{$v=Invoke-RestMethod ('http://127.0.0.1:'+$tg.port+'/health/version') -TimeoutSec 5;$v.commit -ceq $tg.sha}catch{$false}}
# Arret cible : jamais de kill global de node.exe, jamais M06. Le PID suivi (ou, a defaut, le proprietaire du port P16) n'est arrete
# qu'apres controle d'identite (executable, ligne de commande = server.js du runtime P16) et de port (il doit posseder le listener P16).
function ChildIdentity([int]$procId){
 $c=Get-CimInstance Win32_Process -Filter ('ProcessId='+$procId) -ErrorAction SilentlyContinue
 if($c -and $c.ExecutablePath -ieq $node -and $c.CommandLine -and $c.CommandLine.IndexOf((Join-Path $runtime 'server.js'),[StringComparison]::OrdinalIgnoreCase) -ge 0){$c}else{$null}
}
function StopChild{
 Require ($tg.port -ne $mg.port) 'LOCAL_SUPERVISOR_TARGET_IS_M06'
 $t=Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
 if($t -and $t.State -eq 'Running'){Stop-ScheduledTask -TaskName $name}
 $target=$null
 if(Test-Path -LiteralPath $pidFile){
  $rec=Get-Content -LiteralPath $pidFile -Raw|ConvertFrom-Json
  $gp=Get-Process -Id ([int]$rec.pid) -ErrorAction SilentlyContinue
  if($gp -and $gp.StartTime.ToString('o') -ceq $rec.started -and (ChildIdentity ([int]$rec.pid))){$target=[int]$rec.pid}
 }
 if(!$target){foreach($o in @(Listener|ForEach-Object{$_.OwningProcess}|Select-Object -Unique)){if(ChildIdentity ([int]$o)){$target=[int]$o}}}
 if(!$target){
  Require ((Listener).Count -eq 0) 'LOCAL_SUPERVISOR_LISTENER_NOT_P16_RUNTIME'
  Write-Host '[ACQUIS] aucun processus P16 a arreter (port libre)'
  return $null
 }
 Require (@(Listener|Where-Object{$_.OwningProcess -eq $target}).Count -gt 0) 'LOCAL_SUPERVISOR_PID_DOES_NOT_OWN_P16_PORT'
 Stop-Process -Id $target -Force
 $dl=(Get-Date).AddSeconds(30);while((Listener).Count -gt 0 -and (Get-Date) -lt $dl){Start-Sleep -Milliseconds 500}
 Require ((Listener).Count -eq 0) 'LOCAL_SUPERVISOR_PORT_NOT_RELEASED'
 Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
 Write-Host ('[OK] processus enfant P16 PID '+$target+' arrete (cible, identite et port controles)')
 return $target
}
switch($Action){
 'Status'{
  $t=Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  $l=Listener
  Write-Host ('[SUPERVISEUR] tache='+$(if($t){$t.State}else{'ABSENTE'})+' listener='+$(if($l.Count -gt 0){'OUI'}else{'NON'})+' health='+$(if(Health){'OK'}else{'KO'}))
  exit $(if($t -and $l.Count -gt 0 -and (Health)){0}else{1})
 }
 'Install'{
  Require (Test-Path -LiteralPath $node) 'LOCAL_SUPERVISOR_NODE_MISSING'
  Require (Test-Path -LiteralPath (Join-Path $runtime 'server.js')) 'LOCAL_SUPERVISOR_RUNTIME_MISSING'
  Require ((Listener).Count -gt 0 -and (Health)) 'LOCAL_SUPERVISOR_P16_MUST_BE_RUNNING_TO_CAPTURE_LAUNCH'
  $owner=(Listener)[0].OwningProcess
  $proc=Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$owner)
  Require ($proc.ExecutablePath -ieq $node -and $proc.CommandLine.IndexOf((Join-Path $runtime 'server.js'),[StringComparison]::OrdinalIgnoreCase) -ge 0) 'LOCAL_SUPERVISOR_LISTENER_NOT_P16_RUNTIME'
  New-Item -ItemType Directory -Force -Path $home1|Out-Null
  # ligne de commande du serveur actuellement valide (aucun secret : les arguments ne portent pas de mot de passe)
  ([ordered]@{commandLine=$proc.CommandLine;node=$node;runtime=$runtime;capturedAt=(Get-Date -Format o)}|ConvertTo-Json)|Set-Content -LiteralPath $launchFile -Encoding UTF8
  $self=Join-Path $PSScriptRoot 'Install-P16-Supervisor.ps1'
  $act=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "'+$self+'" -Action Run')
  $trg=New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $set=New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
  Register-ScheduledTask -TaskName $name -Action $act -Trigger $trg -Settings $set -Description 'Komerce P16 (isole) - supervision locale, jamais M06' -Force|Out-Null
  Write-Host ('[ACQUIS] tache '+$name+' enregistree (idempotent). Qualification a faire : redemarrer la session puis -Action Status.')
 }
 'Run'{
  Require (Test-Path -LiteralPath $launchFile) 'LOCAL_SUPERVISOR_LAUNCH_NOT_CAPTURED'
  $cfg=Get-Content -LiteralPath $launchFile -Raw|ConvertFrom-Json
  while($true){
   if((Listener).Count -eq 0){
    $cred=Import-Clixml -LiteralPath $vault;Require ($cred -is [PSCredential] -and $cred.UserName -ceq 'postgres') 'LOCAL_VAULT_INVALID'
    $psi=New-Object Diagnostics.ProcessStartInfo
    $psi.FileName=$cfg.node;$psi.WorkingDirectory=$cfg.runtime;$psi.UseShellExecute=$false;$psi.WindowStyle='Hidden'
    $psi.EnvironmentVariables['NODE_ENV']='test';$psi.EnvironmentVariables['KOMERCE_ENV']='test';$psi.EnvironmentVariables['PORT']=[string]$tg.port
    # P16 seulement (jamais M06/staging) : une recette complete partage 127.0.0.1 et depasse le limiteur global ; interrupteur produit, sans effet si NODE_ENV=production
    $psi.EnvironmentVariables['DISABLE_RATE_LIMIT']='1'
    $psi.EnvironmentVariables['DATABASE_URL']='postgres://postgres:'+[Uri]::EscapeDataString($cred.GetNetworkCredential().Password)+'@127.0.0.1:'+$tg.pgPort+'/'+$tg.database
    $psi.Arguments=($cfg.commandLine.Substring($cfg.commandLine.IndexOf('.exe')+4).TrimStart('"',' '))
    $p=[Diagnostics.Process]::Start($psi);$cred=$null
    ([ordered]@{pid=$p.Id;started=$p.StartTime.ToString('o');runtime=$cfg.runtime}|ConvertTo-Json)|Set-Content -LiteralPath $pidFile -Encoding UTF8
    Start-Sleep -Seconds 20
    if(!(Health)){try{$p.Kill()}catch{}}
   }
   Start-Sleep -Seconds 30
  }
 }
 'Stop'{[void](StopChild)}
 'Restart'{
  $old=StopChild
  Require ((Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue)) 'LOCAL_SUPERVISOR_TASK_ABSENT'
  Start-ScheduledTask -TaskName $name
  $dl=(Get-Date).AddSeconds(120);$new=$null
  while((Get-Date) -lt $dl -and !$new){Start-Sleep -Seconds 2;$l=Listener;if($l.Count -gt 0 -and (Health)){$o=[int]$l[0].OwningProcess;if(ChildIdentity $o){$new=$o}}}
  Require ($new) 'LOCAL_SUPERVISOR_RESTART_NOT_VALIDATED'
  Require (!$old -or $new -ne $old) 'LOCAL_SUPERVISOR_SAME_PID_AFTER_RESTART'
  Write-Host ('[ACQUIS] nouveau runtime P16 valide : PID '+$new+' (ancien '+$old+'), identite, port '+$tg.port+' et commit '+$tg.sha.Substring(0,9)+' controles')
 }
 'Uninstall'{
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host ('[OK] tache '+$name+' supprimee (le serveur P16 en cours n est pas arrete).')
 }
}
