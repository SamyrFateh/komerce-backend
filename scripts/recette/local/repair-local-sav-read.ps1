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
function GetSavReadPatch($actual){
 $anchor='  const order = await findOrder(executor, normalizeReference(reference), scope);'
 $block=@'
  // BEGIN G6 local SAV eligibility (read only)
  const ref = normalizeReference(reference);
  let order;
  try {
    order = await findOrder(executor, ref, scope);
  } catch (error) {
    if (error.code !== 'RETURN_ORDER_NOT_FOUND' || !scope ||
        actor.role !== 'agent_relais' || !UUID.test(String(actor.id || '')) ||
        process.env.KOMERCE_ENV !== 'test' || process.env.NODE_ENV !== 'test' ||
        process.env.KOMERCE_LOCAL_RECIPE_ENABLED !== '1' ||
        Object.keys(process.env).some(k => k.startsWith('RAILWAY_') && process.env[k])) throw error;
    const { rows } = await executor.query(
      `SELECT o.id, o.reference, o.status, o.payment_status, o.relais_id, o.market_id
         FROM orders o
        WHERE o.reference = $1 AND o.relais_id = $2::uuid AND o.simulation_scope = 'G6-LOCAL'
          AND EXISTS (SELECT 1 FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id
                       WHERE u.id=$3::uuid AND u.role='agent_relais' AND u.relais_id=o.relais_id
                         AND lower(u.email) LIKE '%@komerce.test')`,
      [ref, scope, actor.id]
    );
    if (rows.length !== 1) throw error;
    try {
      await require('./g6-local-recipe-scope-guard').assertPaidOrder(executor, rows[0].id);
    } catch (denied) {
      if (denied.status === 403 && /^LOCAL_RECIPE_[A-Z0-9_]+$/.test(denied.code || '')) throw error;
      throw denied;
    }
    order = rows[0];
  }
  // END G6 local SAV eligibility (read only)
'@
 $nl=if($actual.Contains(([string][char]13+[char]10))){[string][char]13+[char]10}else{[string][char]10}
 $block=$block.Replace(([string][char]13+[char]10),[string][char]10).Replace([string][char]10,$nl)
 return @{Anchor=$anchor;Block=$block}
}
function AssertSavReadDelta($runtime,$rel,$actual){
 $baseBlob=& git.exe -C $runtime rev-parse ("HEAD:"+$rel)
 Require ($LASTEXITCODE -eq 0 -and $baseBlob -cmatch '^[a-f0-9]{40}$') 'LOCAL_SAV_BASE_MISSING'
 $patch=GetSavReadPatch $actual
 Require ([regex]::Matches($actual,[regex]::Escape($patch.Block)).Count -eq 1) 'LOCAL_SAV_UNEXPECTED_DIFF'
 $original=$actual.Replace($patch.Block,$patch.Anchor)
 $temp=[IO.Path]::GetTempFileName()
 try{
  $utf8=New-Object System.Text.UTF8Encoding($false)
  [IO.File]::WriteAllBytes($temp,$utf8.GetBytes($original))
  $actualBlob=& git.exe -C $runtime hash-object ("--path="+$rel) $temp
  Require ($LASTEXITCODE -eq 0 -and $actualBlob -ceq $baseBlob) 'LOCAL_SAV_UNEXPECTED_DIFF'
 }finally{Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue}
}
$lock=$null
try{
 Require ($ExpectedSha -cmatch '^[a-f0-9]{40}$' -and $ExpectedFingerprint -cmatch '^[a-f0-9]{24}$') 'LOCAL_EXPLICIT_TARGET_PIN_REQUIRED'
 $runtime=Join-Path $root ('komerce-runtime-main-'+$ExpectedSha.Substring(0,9))
 $rel='services/relay-return-request-service.js'
 $target=Join-Path $runtime $rel
 $lock=[IO.File]::Open((Join-Path $root 'cache\main-alignment.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
 $head=& git.exe -C $runtime rev-parse HEAD
 Require ($LASTEXITCODE -eq 0 -and $head -ceq $ExpectedSha) 'LOCAL_RUNTIME_SHA_DRIFT'
 Require (!(Test-Path -LiteralPath (Join-Path $runtime '.env'))) 'LOCAL_RUNTIME_ENV_FILE_PRESENT'
 $dirty=@(& git.exe -C $runtime diff --name-only HEAD)
 Require ($LASTEXITCODE -eq 0 -and @($dirty|Where-Object {$_ -notin @('bootstrap/v44-front.js','middleware/rate-limit.js','middleware/internal-static-guard.js',$rel)}).Count -eq 0) 'LOCAL_RUNTIME_UNEXPECTED_DIFF'
 if($dirty -contains 'middleware/internal-static-guard.js'){
  $staticRel='middleware/internal-static-guard.js'
  AssertStaticGuardDelta $runtime $staticRel ([IO.File]::ReadAllText((Join-Path $runtime $staticRel)))
 }
 Require ((AssetStatus) -eq 200) 'LOCAL_SHIPPING_FIX_REQUIRED'
 Require (Test-Path -LiteralPath (Join-Path $runtime 'services/g6-local-recipe-scope-guard.js')) 'LOCAL_SAV_SCOPE_GUARD_MISSING'
 $raw=[IO.File]::ReadAllText($target)
 $patch=GetSavReadPatch $raw
 $already=$raw.Contains('// BEGIN G6 local SAV eligibility (read only)')
 if($already){AssertSavReadDelta $runtime $rel $raw}else{
  $baseBlob=& git.exe -C $runtime rev-parse ("HEAD:"+$rel)
  Require ($LASTEXITCODE -eq 0) 'LOCAL_SAV_BASE_MISSING'
  $actualBlob=& git.exe -C $runtime hash-object ("--path="+$rel) $target
  Require ($LASTEXITCODE -eq 0 -and $actualBlob -ceq $baseBlob -and [regex]::Matches($raw,[regex]::Escape($patch.Anchor)).Count -eq 1) 'LOCAL_SAV_BASE_DRIFT'
 }
 $state=Get-Content -LiteralPath $statePath -Raw|ConvertFrom-Json
 $server=AssertServer $state
 $scheduled=Get-ScheduledTask -TaskName $task
 Require ($scheduled.State -eq 'Running') 'LOCAL_SERVICE_TASK_NOT_RUNNING'
 if(!$already){
  $patched=$raw.Replace($patch.Anchor,$patch.Block)
  AssertSavReadDelta $runtime $rel $patched
  $utf8=New-Object System.Text.UTF8Encoding($false)
  $temp=Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString()+'.js')
  try{
   [IO.File]::WriteAllBytes($temp,$utf8.GetBytes($patched))
   & $node --check $temp 2>&1 | Out-Null
   Require ($LASTEXITCODE -eq 0) 'LOCAL_SAV_JS_SYNTAX_INVALID'
  }finally{Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue}
  [IO.File]::WriteAllBytes($target,$utf8.GetBytes($patched))
 }
 Write-Host '[VERT] SAV : lecture de recette locale uniquement ; mutations intactes'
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
 throw 'LOCAL_SERVICE_RESTART_NOT_READY'
}catch{
 $message=$_.Exception.Message
 if($message -notmatch '^LOCAL_[A-Z0-9_]+$'){$message='LOCAL_SAV_REPAIR_FAILED'}
 Write-Host ('[ROUGE] '+$message) -ForegroundColor Red
 exit 1
}finally{if($lock){$lock.Dispose()}}
