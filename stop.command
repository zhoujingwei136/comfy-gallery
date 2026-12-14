#!/bin/bash
# 双击关闭 ComfyUI 图库（默认端口 8765，可传参指定其他端口）
cd "$(dirname "$0")" || exit 1
PORT="${1:-8765}"

PIDS=$(lsof -nP -ti tcp:"$PORT" -sTCP:LISTEN 2>/dev/null)
if [ -z "$PIDS" ]; then
  echo "图库当前没有在运行（端口 $PORT 无监听）。"
else
  echo "正在停止图库（端口 ${PORT}）…"
  kill $PIDS 2>/dev/null

  for _ in 1 2 3 4 5; do
    sleep 0.4
    lsof -nP -ti tcp:"$PORT" -sTCP:LISTEN >/dev/null 2>&1 || break
  done

  if lsof -nP -ti tcp:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
    kill -9 $PIDS 2>/dev/null
    echo "已强制停止图库。"
  else
    echo "图库已停止，可以关闭这个窗口了。"
  fi
fi
sleep 1
