# 抽奖软件启动脚本（star-orbit 分支）
#
# 用法：
#   1. 双击 启动抽奖.bat（推荐），或
#   2. powershell -NoProfile -ExecutionPolicy Bypass -File 'start-lottery.ps1'
#
# 行为：
#   · 每次启动前完整构建（领域层 bundle + vite + orbit 入口覆盖）
#   · 清理残留 electron 进程与 ELECTRON_RUN_AS_NODE（M0 踩过的坑）
#   · 窗口保持打开，关闭窗口即退出本脚本
#
# 注意：本文件含中文，必须保存为 UTF-8 with BOM + CRLF
#      （PowerShell 5.1 对无 BOM 文件按 GBK 解析会吞行报错）

$ErrorActionPreference = 'Stop'

# 定位仓库根（脚本在根目录，不用 cwd——从快捷方式启动时 cwd 不可靠）
$root = $PSScriptRoot
if (-not $root) { $root = Split-Path -Parent $MyInvocation.MyCommand.Path }
Set-Location $root

Write-Host ''
Write-Host '══════════ 抽奖软件 · star-orbit ══════════' -ForegroundColor Yellow

# ── 1. 清理残留运行态 ──────────────────────────────
Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

# ── 2. 检查依赖 ────────────────────────────────────
if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) {
    Write-Host '[setup] 首次运行：安装依赖（需要几分钟）...' -ForegroundColor Cyan
    & 'C:\Program Files\nodejs\npm.cmd' install
    if ($LASTEXITCODE -ne 0) { Write-Error 'npm install 失败'; Read-Host '按回车退出'; exit 1 }
    # electron 二进制走国内镜像（registry 直连可达但二进制下载常失败）
    $ver = (Get-Content 'node_modules\electron\package.json' -Raw | ConvertFrom-Json).version
    $cache = "$env:LOCALAPPDATA\electron\Cache"
    New-Item -ItemType Directory -Force -Path $cache | Out-Null
    $zip = Join-Path $cache "electron-v$ver-win32-x64.zip"
    if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) {
        Write-Host "[setup] 下载 electron 二进制（npmmirror 镜像）..." -ForegroundColor Cyan
        curl.exe -L --fail --retry 3 --connect-timeout 20 --max-time 900 -o $zip "https://npmmirror.com/mirrors/electron/$ver/electron-v$ver-win32-x64.zip"
        if ((Test-Path $zip) -and ((Get-Item $zip).Length -gt 50MB)) {
            New-Item -ItemType Directory -Force -Path 'node_modules\electron\dist' | Out-Null
            Expand-Archive -Path $zip -DestinationPath 'node_modules\electron\dist' -Force
            Set-Content -Path 'node_modules\electron\path.txt' -Value 'electron.exe' -NoNewline -Encoding ascii
            Write-Host '[setup] electron 二进制就位' -ForegroundColor Green
        }
    }
}

# ── 3. 构建 ────────────────────────────────────────
Write-Host '[build] 构建中...' -ForegroundColor Cyan
node scripts\build-orbit.mjs
if ($LASTEXITCODE -ne 0) { Write-Error '构建失败'; Read-Host '按回车退出'; exit 1 }
node scripts\build-main.mjs
if ($LASTEXITCODE -ne 0) { Write-Error '主进程构建失败'; Read-Host '按回车退出'; exit 1 }

# ── 4. 启动（窗口留给你，脚本等它退出）─────────────
Write-Host '[start] 启动应用（关闭窗口即退出）...' -ForegroundColor Green
Write-Host ''
$env:ELECTRON_ENABLE_LOGGING = '0'
& 'node_modules\electron\dist\electron.exe' 'dist\main\main.cjs'

# 窗口关闭后回到这里
Write-Host ''
Write-Host '[exit] 应用已关闭' -ForegroundColor DarkGray
