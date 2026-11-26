#!/bin/zsh
# 双击运行：用最新代码重新打包，再在本机 8787 端口启动网站（cpolar 穿透的就是这个端口）。
# 先把原来跑网站的那个终端窗口关掉，再双击这个文件。关掉这个窗口，网站就停了。
cd "$(dirname "$0")" || exit 1
NODE_DIR="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin"
if ! command -v node >/dev/null 2>&1 && [ -x "$NODE_DIR/node" ]; then export PATH="$NODE_DIR:$PATH"; fi
command -v node >/dev/null 2>&1 || { echo "找不到 Node.js，无法启动。"; read -r; exit 1; }
echo "正在打包（大约一两分钟）…"
node scripts/run-framework.mjs build || { echo ""; echo "打包失败，把上面的报错截图发给 Claude。"; read -r; exit 1; }
# 旧网站可能还在后台占着 8787（窗口关了它也不一定停），先把它停掉。
OLD=$(lsof -ti tcp:8787 -sTCP:LISTEN 2>/dev/null)
if [ -n "$OLD" ]; then
  echo "发现旧网站还在运行，正在停止…"
  for PID in ${(f)OLD}; do ps -o pid=,command= -p $PID 2>/dev/null; kill $PID 2>/dev/null; done
  sleep 2
  for PID in ${(f)"$(lsof -ti tcp:8787 -sTCP:LISTEN 2>/dev/null)"}; do kill -9 $PID 2>/dev/null; done
  pkill -f "scripts/start-local.mjs" 2>/dev/null
  sleep 1
fi
node scripts/migrate-local.mjs || { echo "数据库准备失败，请查看上方错误。"; read -r; exit 1; }
echo ""; echo "ManGo 已启动：http://127.0.0.1:8787   （不要关闭这个窗口，cpolar 也保持开着）"; echo ""
caffeinate -i node scripts/start-local.mjs
