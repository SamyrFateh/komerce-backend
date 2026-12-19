[CmdletBinding()]
param(
 [ValidateSet('Status','Install','Run','Uninstall')][string]$Action='Status'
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
function Listener{@(Get-NetTCPConnection -LocalPort $tg.port -State Listen -ErrorAction SilentlyContinue)}
function Health{try{$v=Invoke-RestMethod ('http://127.0.0.1:'+$tg.port+'/health/version') -TimeoutSec 5;$v.commit -ceq $tg.sha}catch{$false}}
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
    $psi.EnvironmentVariables['DATABASE_URL']='postgres://postgres:'+[Uri]::EscapeDataString($cred.GetNetworkCredential().Password)+'@127.0.0.1:'+$tg.pgPort+'/'+$tg.database
    $psi.Arguments=($cfg.commandLine.Substring($cfg.commandLine.IndexOf('.exe')+4).TrimStart('"',' '))
    $p=[Diagnostics.Process]::Start($psi);$cred=$null
    Start-Sleep -Seconds 20
    if(!(Health)){try{$p.Kill()}catch{}}
   }
   Start-Sleep -Seconds 30
  }
 }
 'Uninstall'{
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host ('[OK] tache '+$name+' supprimee (le serveur P16 en cours n est pas arrete).')
 }
}
