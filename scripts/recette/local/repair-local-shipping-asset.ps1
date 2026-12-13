[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$ExpectedSha,
 [Parameter(Mandatory=$true)][string]$ExpectedFingerprint
)
$ErrorActionPreference='Stop'
function Require($ok,[string]$code){if(!$ok){throw $code}}
$root='D:\Komerce\Recette'
$task='Komerce-V44-Recette-Locale'
$serviceHome=Join-Path $env:LOCALAPPDATA 'Komerce\Recette\service'
$statePath=Join-Path $serviceHome 'state.json'
$node=Join-Path $root 'runtime\node.exe'
$asset='/dashboards/v44/bridge/logistics-presentation.js'
function AssetStatus {
 try{(Invoke-WebRequest ('http://127.0.0.1:3917'+$asset) -UseBasicParsing -TimeoutSec 5).StatusCode}
 catch{if($_.Exception.Response){[int]$_.Exception.Response.StatusCode}else{0}}
}
function AssertServer($state){
 Require ($state.status -ceq 'READY' -and $state.fingerprint -ceq $ExpectedFingerprint) 'LOCAL_SERVICE_STATE_MISMATCH'
 $listeners=@(Get-NetTCPConnection -LocalPort 3917 -State Listen -ErrorAction SilentlyContinue)
 Require ($listeners.Count -gt 0 -and @($listeners|Where-Object {$_.LocalAddress -ne '127.0.0.1' -or $_.OwningProcess -ne $state.pid}).Count -eq 0) 'LOCAL_LISTENER_MISMATCH'
 $process=Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$state.pid)
 Require ($process.ExecutablePath -ieq $node -and $process.CommandLine -match 'network-guard[.]cjs' -and $process.CommandLine.IndexOf((Join-Path $runtime 'server.js'),[StringComparison]::OrdinalIgnoreCase) -ge 0) 'LOCAL_SERVER_PROCESS_MISMATCH'
 $h=Invoke-RestMethod 'http://127.0.0.1:3917/health' -TimeoutSec 5
 $v=Invoke-RestMethod 'http://127.0.0.1:3917/health/version' -TimeoutSec 5
 Require ($h.target.db_fingerprint -ceq $ExpectedFingerprint -and $h.target.identity.komerce_env -ceq 'test' -and !$h.target.identity.railway_environment -and $v.commit -ceq $ExpectedSha -and $v.flags.stripe_mode -ceq 'test') 'LOCAL_RUNTIME_TARGET_DRIFT'
 return $process
}
function AssertStaticGuardDelta($runtime,$rel,$actual){
 $baseBlob=& git.exe -C $runtime rev-parse ("HEAD:"+$rel)
 Require ($LASTEXITCODE -eq 0 -and $baseBlob -cmatch '^[a-f0-9]{40}$') 'LOCAL_STATIC_GUARD_BASE_MISSING'
 $anchor="        '/dashboards/v44/bridge/relay.js', '/dashboards/v44/bridge/transport.js',"
 $nl=if($actual.Contains(([string][char]13+[char]10))){[string][char]13+[char]10}else{[string][char]10}
 $added=$anchor+$nl+"        '/dashboards/v44/bridge/logistics-presentation.js',"
 Require ([regex]::Matches($actual,[regex]::Escape($added)).Count -eq 1) 'LOCAL_STATIC_GUARD_UNEXPECTED_DIFF'
 $original=$actual.Replace($added,$anchor)
 Require (!$original.Contains('/dashboards/v44/bridge/logistics-presentation.js')) 'LOCAL_STATIC_GUARD_UNEXPECTED_DIFF'
 $temp=[IO.Path]::GetTempFileName()
 try{
  $utf8=New-Object System.Text.UTF8Encoding($false)
  [IO.File]::WriteAllBytes($temp,$utf8.GetBytes($original))
  $actualBlob=& git.exe -C $runtime hash-object ("--path="+$rel) $temp
  Require ($LASTEXITCODE -eq 0 -and $actualBlob -ceq $baseBlob) 'LOCAL_STATIC_GUARD_UNEXPECTED_DIFF'
 }finally{Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue}
}
$lock=$null
try{
 Require ($ExpectedSha -cmatch '^[a-f0-9]{40}$' -and $ExpectedFingerprint -cmatch '^[a-f0-9]{24}$') 'LOCAL_EXPLICIT_TARGET_PIN_REQUIRED'
 $runtime=Join-Path $root ('komerce-runtime-main-'+$ExpectedSha.Substring(0,9))
 $rel='middleware/internal-static-guard.js'
 $target=Join-Path $runtime $rel
 $lock=[IO.File]::Open((Join-Path $root 'cache\main-alignment.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
 $head=& git.exe -C $runtime rev-parse HEAD
 Require ($LASTEXITCODE -eq 0 -and $head -ceq $ExpectedSha) 'LOCAL_RUNTIME_SHA_DRIFT'
 Require (!(Test-Path -LiteralPath (Join-Path $runtime '.env'))) 'LOCAL_RUNTIME_ENV_FILE_PRESENT'
 $dirty=@(& git.exe -C $runtime diff --name-only HEAD)
 Require ($LASTEXITCODE -eq 0 -and @($dirty|Where-Object {$_ -notin @('bootstrap/v44-front.js','middleware/rate-limit.js',$rel)}).Count -eq 0) 'LOCAL_RUNTIME_UNEXPECTED_DIFF'
 Require (Test-Path -LiteralPath (Join-Path $runtime 'public\dashboards\v44\bridge\logistics-presentation.js')) 'LOCAL_STATIC_ASSET_MISSING'
 $raw=[IO.File]::ReadAllText($target)
 $anchor="        '/dashboards/v44/bridge/relay.js', '/dashboards/v44/bridge/transport.js',"
 $already=$raw.Contains($asset)
 if($already){AssertStaticGuardDelta $runtime $rel $raw}else{
  $baseBlob=& git.exe -C $runtime rev-parse ("HEAD:"+$rel)
  Require ($LASTEXITCODE -eq 0) 'LOCAL_STATIC_GUARD_BASE_MISSING'
  $actualBlob=& git.exe -C $runtime hash-object ("--path="+$rel) $target
  Require ($LASTEXITCODE -eq 0 -and $actualBlob -ceq $baseBlob -and [regex]::Matches($raw,[regex]::Escape($anchor)).Count -eq 1) 'LOCAL_STATIC_GUARD_BASE_DRIFT'
 }
 $state=Get-Content -LiteralPath $statePath -Raw|ConvertFrom-Json
 $server=AssertServer $state
 $status=AssetStatus
 if($already -and $status -eq 200){Write-Host '[VERT] Asset deja servi ; aucun redemarrage';exit 0}
 Require ($status -eq 404) 'LOCAL_STATIC_ASSET_STATUS_UNEXPECTED'
 $scheduled=Get-ScheduledTask -TaskName $task
 Require ($scheduled.State -eq 'Running') 'LOCAL_SERVICE_TASK_NOT_RUNNING'
 if(!$already){
  $nl=if($raw.Contains(([string][char]13+[char]10))){[string][char]13+[char]10}else{[string][char]10}
  $patched=$raw.Replace($anchor,$anchor+$nl+"        '/dashboards/v44/bridge/logistics-presentation.js',")
  AssertStaticGuardDelta $runtime $rel $patched
  $utf8=New-Object System.Text.UTF8Encoding($false)
  [IO.File]::WriteAllBytes($target,$utf8.GetBytes($patched))
 }
 Write-Host '[VERT] Autorisation statique exacte ajoutee ; autres gardes inchanges'
 Stop-ScheduledTask -TaskName $task
 $old=Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$state.pid) -ErrorAction SilentlyContinue
 if($old){
  Require ($old.CreationDate -eq $server.CreationDate -and $old.ExecutablePath -ieq $node -and $old.CommandLine -ceq $server.CommandLine) 'LOCAL_OLD_PROCESS_DRIFT'
  Stop-Process -Id ([int]$state.pid) -Force
 }
 for($i=0;$i -lt 20;$i++){
  if((Get-ScheduledTask -TaskName $task).State -ne 'Running' -and @(Get-NetTCPConnection -LocalPort 3917 -State Listen -ErrorAction SilentlyContinue).Count -eq 0){break}
  Start-Sleep -Seconds 1
 }
 Require ((Get-ScheduledTask -TaskName $task).State -ne 'Running' -and @(Get-NetTCPConnection -LocalPort 3917 -State Listen -ErrorAction SilentlyContinue).Count -eq 0) 'LOCAL_SERVICE_STOP_INCOMPLETE'
 $lock.Dispose();$lock=$null
 Start-ScheduledTask -TaskName $task
 for($i=0;$i -lt 90;$i++){
  Start-Sleep -Seconds 1
  try{
   $new=Get-Content -LiteralPath $statePath -Raw|ConvertFrom-Json
   if($new.pid -eq $state.pid){continue}
   $null=AssertServer $new
   if((AssetStatus) -ne 200){continue}
   Write-Host '[VERT] Service redemarre : SHA, empreinte et HTTP 200 concordants'
   exit 0
  }catch{}
 }
 throw 'LOCAL_SERVICE_RESTART_OR_ASSET_NOT_READY'
}catch{
 $message=$_.Exception.Message
 if($message -notmatch '^LOCAL_[A-Z0-9_]+$'){$message='LOCAL_STATIC_REPAIR_FAILED'}
 Write-Host ('[ROUGE] '+$message) -ForegroundColor Red
 exit 1
}finally{if($lock){$lock.Dispose()}}
