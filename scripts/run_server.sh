#!/bin/sh
# run_server.sh - 启动 Python 后端服务
# 用法: ./run_server.sh [端口号]
# 默认端口: 8080

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
SERVER_FILE="$PROJECT_DIR/backend/server.py"
PORT="${1:-8080}"

echo "========================================="
echo "  OpenWrt Network Manager - Backend"
echo "========================================="
echo "服务端口: $PORT"
echo "服务文件: $SERVER_FILE"
echo ""

if ! command -v python3 >/dev/null 2>&1; then
    echo "[错误] 未找到 python3，请先执行: apk add python3"
    exit 1
fi

if [ ! -f "$SERVER_FILE" ]; then
    echo "[错误] 未找到 server.py"
    exit 1
fi

echo "[启动] 后端服务运行中..."
echo "访问地址: http://0.0.0.0:$PORT"
echo "按 Ctrl+C 停止"
echo ""

python3 "$SERVER_FILE" "$PORT"
