#!/bin/sh
# run_monitor.sh - 启动流量监控程序
# 用法: ./run_monitor.sh [网络接口]
# 默认监听 br-lan 接口

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
MONITOR_BIN="$PROJECT_DIR/c_monitor/traffic_monitor"
OUTPUT_FILE="$PROJECT_DIR/data/traffic.json"
INTERFACE="${1:-br-lan}"

echo "========================================="
echo "  OpenWrt 流量监控程序"
echo "========================================="
echo "监听接口: $INTERFACE"
echo "输出文件: $OUTPUT_FILE"
echo ""

# 若输出文件不存在，从示例模板初始化
if [ ! -f "$OUTPUT_FILE" ] && [ -f "$PROJECT_DIR/data/traffic.json.example" ]; then
    cp "$PROJECT_DIR/data/traffic.json.example" "$OUTPUT_FILE"
fi

# 检查可执行文件是否存在
if [ ! -f "$MONITOR_BIN" ]; then
    echo "[错误] 未找到 traffic_monitor 可执行文件"
    echo "请先在 Linux 环境下编译: cd c_monitor && make"
    exit 1
fi

# 添加执行权限
chmod +x "$MONITOR_BIN"

# 启动监控程序
echo "[启动] 流量监控程序运行中..."
echo "按 Ctrl+C 停止"
echo ""

"$MONITOR_BIN" "$INTERFACE" "$OUTPUT_FILE"
