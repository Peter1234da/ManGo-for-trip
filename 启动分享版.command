#!/bin/zsh
# 双击运行：在本机 8787 端口启动 ManGo 正式版，供 cpolar 内网穿透给朋友使用。
# 关掉这个窗口，网站就停了。

cd "$(dirname "$0")" || exit 1

NODE_DIR="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin"
if command -v node >/dev/null 2>&1; then :
elif [ -x "$NODE_DIR/node" ]; then export PATH="$NODE_DIR:$PATH"
else echo "找不到 Node.js，无法启动。"; read -r; exit 1
fi

# 分享版用自己的一份拷贝（share-dist），别的地方重新打包 dist 时不会把正在运行的网站弄崩。
if [ "$1" = "--rebuild" ] || [ ! -f share-dist/server/wrangler.json ]; then
  echo "正在打包（第一次大约一两分钟）…"
  node scripts/run-framework.mjs build || { echo "打包失败"; read -r; exit 1; }
  # cpolar 免费版网速很慢，把打包出来的大图压小（不改 public/ 里的原图）
  node scripts/slim-share-assets.mjs
  rsync -a --delete dist/ share-dist/ || { echo "复制失败"; read -r; exit 1; }
fi

node scripts/migrate-local.mjs || { echo "数据库准备失败，请查看上方错误。"; read -r; exit 1; }

echo ""
echo "ManGo 已启动：http://127.0.0.1:8787"
echo "现在去另一个窗口打开 cpolar。不要关闭这个窗口。"
echo ""
caffeinate -i node scripts/start-local.mjs --config share-dist/server/wrangler.json --port 8787
