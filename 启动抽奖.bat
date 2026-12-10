@echo off
rem 抽奖软件启动入口（薄包装：实际逻辑在 start-lottery.ps1）
rem 本文件只做一件事：以正确编码与执行策略调起 ps1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-lottery.ps1"
