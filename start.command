#!/bin/bash
# 双击启动 ComfyUI 图库
cd "$(dirname "$0")" || exit 1
PORT=8765

# 已经在运行就直接打开页面，避免端口冲突
if lsof -nP -ti tcp:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
  if lsof -nP -iTCP:$PORT -sTCP:LISTEN | grep -q "127.0.0.1:$PORT"; then
    echo "图库正在以「仅本机」模式运行。"
    echo "如需局域网访问：先双击 stop.command，再重新启动。"
  fi
  echo "图库已经在运行，正在打开页面…"
  open "http://127.0.0.1:$PORT/"
  sleep 1
  exit 0
fi

# 默认开启局域网访问；只想本机用可改为 python3 server.py
exec python3 server.py --lan
