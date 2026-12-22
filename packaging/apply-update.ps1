# 芯工坊 SNCC · 更新应用脚本（PowerShell 5.1 通用）
#
# 谁在用它：软件里的「重启并更新」。本机服务先把这份脚本复制到
#   %LOCALAPPDATA%\SNCC\update\apply\（不能放在软件文件夹里——它自己就是被更新的对象）
# 再连同 job.json（要做什么、等哪些进程）一起启动它，然后软件自己退出。
#
# 它做的事（任何一步失败都把软件恢复成原样，并在 apply.log 写清原因）：
#   1. 按进程号等 SNCC.exe 和后台服务真的退出（最多 30 秒；谁没退就不动手）
#   2. 把现有的 app\ service\ desktop\ packaging\ 改名成 *.bak-<时间>（改不动就回滚收场）
#   3. robocopy 把暂存的新文件铺进去（被占用的文件重试几次）
#   4. 按包里 update.json 的清单逐个核对 SHA-256——对不上就回滚
#   5. 写 版本.txt、写 done.json（下次启动好提示「已更新到 X.Y.Z」）、删暂存、删 .bak
#   6. 重新启动 desktop\bin\SNCC.exe（演练时 job.json 里 launchExe 为空，就跳过）
#
# 语法按 PowerShell 5.1 写（系统自带的那版）：没有 ?:、没有链式操作符。
param([string]$JobFile)
$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrEmpty($JobFile) -or -not (Test-Path -LiteralPath $JobFile)) {
  Write-Output '没有找到任务文件（job.json）。应用脚本不能单独运行：在软件里点「重启并更新」。'
  exit 1
}

$utf8 = New-Object System.Text.UTF8Encoding($false)
$job = Get-Content -LiteralPath $JobFile -Raw -Encoding UTF8 | ConvertFrom-Json
$logFile = $job.logFile

function Log([string]$msg, [int]$Tries = 20) {
  # 不用 Add-Content（12-19 实测）：有别的程序同时在读这个日志（杀毒软件、测试里的轮询）时，它会不出声地
  # 整段丢行，或者报「Stream was not readable」以后一直写不进去。最后一行「RESULT …」丢了，下次启动就不知道
  # 上一场更新成没成。.NET 的追加写法没有这个毛病；写不进去（被占着）就等 100 毫秒再写，最多试 $Tries 次。
  # 日志这个位置从头到尾一次都写不进（盘满了之类）：后面的行不再干等
  if ($script:logDead -and $Tries -le 20) { $Tries = 1 }
  $line = '[' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '] ' + $msg + "`r`n"
  for ($i = 0; $i -lt $Tries; $i++) {
    try {
      $dir = Split-Path -Parent $logFile
      if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
      [IO.File]::AppendAllText($logFile, $line, $utf8)
      $script:logDead = $false
      return
    } catch {
      Start-Sleep -Milliseconds 100
    }
  }
  $script:logDead = $true
}

function Fail([string]$reason) {
  Log ('RESULT FAILED ' + $reason) 50   # 结果行最要紧：最多等 5 秒也要写出来
  exit 1
}

# 有东西改动了才需要回滚；这两个清单记录改动了什么
$script:moved = New-Object System.Collections.ArrayList      # @{ Name=原名; Bak=备份路径 }
$script:installed = New-Object System.Collections.ArrayList  # 新铺进去的目录

function Rollback {
  Log '开始回滚：把软件恢复成更新前的样子'
  foreach ($d in $script:installed) {
    try {
      Remove-WithRetry -Path $d -Tries 3
      Log ('已删除没装完的新文件：' + $d)
    } catch {
      Log ('回滚时删不掉新文件：' + $d + '（' + $_.Exception.Message + '）')
    }
  }
  foreach ($m in $script:moved) {
    try {
      Rename-Item -LiteralPath $m.Bak -NewName $m.Name -ErrorAction Stop
      Log ('已恢复：' + $m.Name)
    } catch {
      Log ('回滚失败：' + $m.Bak + ' 改不回去。手动把它改名成「' + $m.Name + '」就能回到原来的版本')
    }
  }
  Log '回滚完成'
}

function Remove-WithRetry([string]$Path, [int]$Tries = 5) {
  for ($i = 0; $i -lt $Tries; $i++) {
    try {
      Remove-Item -LiteralPath $Path -Recurse -Force -ErrorAction Stop
      return
    } catch {
      Start-Sleep -Milliseconds 700
    }
  }
  throw ('删不掉：' + $Path)
}

function Copy-WithRetry([string]$From, [string]$To) {
  for ($i = 0; $i -lt 6; $i++) {
    try {
      Copy-Item -LiteralPath $From -Destination $To -Force -ErrorAction Stop
      return
    } catch {
      Start-Sleep -Milliseconds 700
    }
  }
  throw ('复制不了：' + $From)
}

function Rename-WithRetry([string]$Path, [string]$NewName) {
  for ($i = 0; $i -lt 6; $i++) {
    try {
      Rename-Item -LiteralPath $Path -NewName $NewName -ErrorAction Stop
      return
    } catch {
      Start-Sleep -Milliseconds 700
    }
  }
  throw ('改不了名：' + $Path)
}

function Wait-PidsGone([int[]]$Ids, [int]$Seconds) {
  if ($null -eq $Ids -or $Ids.Count -eq 0) { return $true }
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ($true) {
    $alive = @($Ids | Where-Object { $null -ne (Get-Process -Id $_ -ErrorAction SilentlyContinue) })
    if ($alive.Count -eq 0) { return $true }
    if ((Get-Date) -ge $deadline) { return $false }
    Start-Sleep -Milliseconds 400
  }
}

Log ('========== 更新开始（目标版本 v' + $job.version + '）==========')

# ---- 0. 基本检查 ----
if (-not (Test-Path -LiteralPath $job.installDir)) { Fail ('软件文件夹不在了：' + $job.installDir) }
$pendingManifest = Join-Path $job.pendingDir 'update.json'
if (-not (Test-Path -LiteralPath $pendingManifest)) { Fail '暂存里的更新包不见了（update.json 没有）。请重新检查更新。' }
try {
  $manifest = Get-Content -LiteralPath $pendingManifest -Raw -Encoding UTF8 | ConvertFrom-Json
} catch {
  Fail ('暂存里的清单读不出来（' + $_.Exception.Message + '）')
}
if (-not $manifest.version) { Fail '暂存里的清单没有版本号。' }

# ---- 1. 等软件真的退出（按进程号等，最多 30 秒）----
$pidList = @()
if ($null -ne $job.pids) { $pidList = @($job.pids | ForEach-Object { [int]$_ }) }
Log ('等待软件退出：要等的进程号 ' + ($pidList -join ', '))
if (-not (Wait-PidsGone $pidList 30)) {
  $still = @($pidList | Where-Object { $null -ne (Get-Process -Id $_ -ErrorAction SilentlyContinue) })
  Fail ('软件 30 秒内没有退出（还在的进程号 ' + ($still -join ', ') + '），什么都没动。')
}
Log '软件已经全部退出'

# ---- 2. 收拾上次更新可能留下的半成品（*.bak-*）----
$stale = @(Get-ChildItem -LiteralPath $job.installDir -Directory -Filter '*.bak-*' -ErrorAction SilentlyContinue)
foreach ($b in $stale) {
  $orig = $b.Name -replace '\.bak-.+$', ''
  if ([string]::IsNullOrEmpty($orig)) { continue }
  $origPath = Join-Path $job.installDir $orig
  if (Test-Path -LiteralPath $origPath) {
    # 原目录还在 = 上次其实装成了，只是清理没做完：bak 是旧的，直接删
    try {
      Remove-WithRetry -Path $b.FullName -Tries 2
      Log ('清掉了上次残留的旧备份：' + $b.Name)
    } catch {
      Log ('旧备份删不掉（不碍事）：' + $b.Name)
    }
  } else {
    # 原目录不在 = 上次改完名就断了：恢复回去再继续
    try {
      Rename-Item -LiteralPath $b.FullName -NewName $orig -ErrorAction Stop
      Log ('恢复了上次中断的备份：' + $orig)
    } catch {
      Fail ('上次更新中断留下的备份恢复不了：' + $b.Name + '（' + $_.Exception.Message + '）')
    }
  }
}

# ---- 3. 把现有目录改名成 .bak（改不动就回滚收场）----
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$items = @(Get-ChildItem -LiteralPath $job.pendingDir -ErrorAction SilentlyContinue)
foreach ($item in $items) {
  $target = Join-Path $job.installDir $item.Name
  if ($item.PSIsContainer) {
    if (Test-Path -LiteralPath $target) {
      $bakName = $item.Name + '.bak-' + $stamp
      try {
        Rename-WithRetry -Path $target -NewName $bakName
      } catch {
        Rollback
        Fail ('目录改不了名（多半被别的程序占着）：' + $item.Name + '（' + $_.Exception.Message + '）')
      }
      [void]$script:moved.Add(@{ Name = $item.Name; Bak = (Join-Path $job.installDir $bakName) })
      Log ('已备份：' + $item.Name + ' → ' + $bakName)
    }
    robocopy $item.FullName $target /E /R:2 /W:3 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) {
      Rollback
      Fail ('复制新文件失败：' + $item.Name + '（robocopy 退出码 ' + $LASTEXITCODE + '，可能是杀毒软件拦住了）')
    }
    [void]$script:installed.Add($target)
    Log ('已铺新文件：' + $item.Name)
  } else {
    try {
      Copy-WithRetry -From $item.FullName -To $target
    } catch {
      Rollback
      Fail ('复制新文件失败：' + $item.Name + '（' + $_.Exception.Message + '）')
    }
  }
}

# ---- 4. 按包里的清单逐个核对 SHA-256（对不上就回滚）----
$checked = 0
foreach ($f in @($manifest.files)) {
  $rel = $f.path -replace '/', '\'
  $p = Join-Path $job.installDir $rel
  if (-not (Test-Path -LiteralPath $p)) { Rollback; Fail ('文件核对没过（缺文件）：' + $f.path) }
  $h = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower()
  if ($h -ne $f.sha256) { Rollback; Fail ('文件核对没过（SHA-256 不对，包可能被改过）：' + $f.path) }
  $checked++
}
Log ('逐文件核对完成：' + $checked + ' 个文件都没问题')

# ---- 5. 收尾：写 版本.txt / done.json，删暂存，删 .bak ----
$versionText = '芯工坊 SNCC v' + $manifest.version + "`r`n" + '更新时间：' + (Get-Date -Format 'yyyy-MM-dd HH:mm') + "`r`n"
[IO.File]::WriteAllText((Join-Path $job.installDir '版本.txt'), $versionText, $utf8)
try {
  $done = @{ version = $manifest.version; at = (Get-Date -Format 'o') } | ConvertTo-Json
  [IO.File]::WriteAllText($job.doneFile, $done, $utf8)
} catch {
  Log ('done.json 没写成（下次启动会当成没装成，多提示一次，不影响软件）：' + $_.Exception.Message)
}
try {
  Remove-WithRetry -Path $job.pendingDir -Tries 3
  Log '已清理暂存的更新包'
} catch {
  Log ('暂存文件夹删不掉（不碍事，下次启动会收）：' + $_.Exception.Message)
}
foreach ($m in $script:moved) {
  try {
    Remove-WithRetry -Path $m.Bak -Tries 3
    Log ('已删除旧版本备份：' + $m.Name)
  } catch {
    Log ('旧版本备份删不掉（不碍事，下次更新会再清）：' + $m.Bak)
  }
}

# ---- 6. 重新启动芯工坊（演练时 launchExe 为空，跳过）----
# 启动失败不算更新失败：文件都装好了，学生手动打开也一样
if ($job.launchExe -and (Test-Path -LiteralPath $job.launchExe)) {
  try {
    Log '重新启动芯工坊'
    Start-Process -FilePath $job.launchExe -WorkingDirectory $job.installDir
  } catch {
    Log ('重新启动失败（更新本身已经装好，手动打开就行）：' + $_.Exception.Message)
  }
} else {
  Log '不启动窗口（演练模式，或这个安装没有桌面窗口）'
}
Log ('RESULT OK v' + $manifest.version) 50
exit 0
