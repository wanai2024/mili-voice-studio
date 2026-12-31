@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 米粒配音台启动中，浏览器将打开 http://127.0.0.1:8765
echo 关闭本窗口即可停止服务。
start "" http://127.0.0.1:8765
python -m http.server 8765 --bind 127.0.0.1
