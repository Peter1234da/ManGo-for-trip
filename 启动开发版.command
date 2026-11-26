#!/bin/zsh
# 双击运行：用当前代码在本机 5173 端口启动 ManGo 开发版（供 Claude 实测/验收）。
# 关掉这个窗口，服务就停了。不影响 8787 分享版。
cd "$(dirname "$0")" || exit 1
NODE_DIR="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin"
if ! command -v node >/dev/null 2>&1 && [ -x "$NODE_DIR/node" ]; then export PATH="$NODE_DIR:$PATH"; fi
command -v node >/dev/null 2>&1 || { echo "找不到 Node.js，无法启动。"; read -r; exit 1; }
node scripts/migrate-local.mjs || { echo "数据库准备失败，请查看上方错误。"; read -r; exit 1; }
echo ""; echo "ManGo 开发版启动中：http://localhost:5173  （不要关闭这个窗口）"; echo ""
node scripts/run-framework.mjs dev
