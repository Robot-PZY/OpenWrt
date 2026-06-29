#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""OpenWrt monitor system backend server."""

from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import unquote, urlparse
import json
import mimetypes
import os
import re
import socket
import subprocess
import sys
from datetime import datetime


PROJECT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRONTEND_DIR = os.path.join(PROJECT_DIR, "frontend")
TRAFFIC_JSON_PATH = os.path.join(PROJECT_DIR, "data", "traffic.json")
SCRIPTS_DIR = os.path.join(PROJECT_DIR, "scripts")

ALLOWED_PROTOCOLS = ["tcp", "udp", "icmp"]
ALLOWED_ACTIONS = ["accept", "reject", "drop"]
ALLOWED_STATIC_FILES = {"index.html", "style.css", "app.js"}
IP_PATTERN = re.compile(r"^(\d{1,3}\.){3}\d{1,3}$")
SECTION_PATTERN = re.compile(r"^@rule\[\d+\]$")
PORT_MIN = 1
PORT_MAX = 65535
MONITOR_INTERFACE = os.environ.get("OWRT_MONITOR_IFACE", "br-lan")


def validate_ip(ip_str):
    if not ip_str:
        return False, "IP 地址不能为空"
    if not IP_PATTERN.match(ip_str):
        return False, "IP 地址格式不正确"

    for part in ip_str.split("."):
        if not 0 <= int(part) <= 255:
            return False, f"IP 地址字段超出范围: {part}"
    return True, ""


def validate_port(port_str):
    if port_str in (None, ""):
        return False, "端口不能为空"
    try:
        port = int(port_str)
    except ValueError:
        return False, "端口必须是数字"

    if not PORT_MIN <= port <= PORT_MAX:
        return False, f"端口必须在 {PORT_MIN}-{PORT_MAX} 之间"
    return True, ""


def validate_protocol(protocol):
    if protocol not in ALLOWED_PROTOCOLS:
        return False, f"协议必须为 {', '.join(ALLOWED_PROTOCOLS)}"
    return True, ""


def validate_action(action):
    if action not in ALLOWED_ACTIONS:
        return False, f"动作必须为 {', '.join(ALLOWED_ACTIONS)}"
    return True, ""


def validate_firewall_params(params):
    required_fields = ["protocol", "src_ip", "dst_ip", "action"]
    for field in required_fields:
        if not params.get(field):
            return False, f"缺少必填字段: {field}"

    valid, message = validate_protocol(params["protocol"])
    if not valid:
        return False, message

    valid, message = validate_action(params["action"])
    if not valid:
        return False, message

    valid, message = validate_ip(params["src_ip"])
    if not valid:
        return False, f"源地址错误: {message}"

    valid, message = validate_ip(params["dst_ip"])
    if not valid:
        return False, f"目的地址错误: {message}"

    if params["protocol"] != "icmp":
        valid, message = validate_port(params.get("port"))
        if not valid:
            return False, f"目的端口错误: {message}"

    src_port = params.get("src_port", "")
    if src_port:
        valid, message = validate_port(src_port)
        if not valid:
            return False, f"源端口错误: {message}"

    return True, ""


def load_traffic_records():
    if not os.path.exists(TRAFFIC_JSON_PATH):
        return "", []

    with open(TRAFFIC_JSON_PATH, "r", encoding="utf-8") as file:
        payload = json.load(file)
    return payload.get("timestamp", ""), payload.get("records", [])


def run_script(script_name, args=None):
    script_path = os.path.join(SCRIPTS_DIR, script_name)
    if not os.path.exists(script_path):
        return False, "", f"脚本不存在: {script_name}"

    command = ["/bin/sh", script_path]
    if args:
        command.extend(args)

    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=10, check=False)
    except subprocess.TimeoutExpired:
        return False, "", "脚本执行超时"
    except Exception as exc:
        return False, "", str(exc)

    return result.returncode == 0, result.stdout, result.stderr


def parse_uci_list(output):
    rules = []
    index = 1
    for line in output.splitlines():
        if not line or line.startswith("SECTION_ID|"):
            continue
        parts = line.split("|")
        if len(parts) < 7:
            continue
        rules.append({
            "index": index,
            "section_id": parts[0],
            "name": parts[1],
            "target": parts[2],
            "prot": parts[3],
            "source": parts[4],
            "destination": parts[5],
            "port": "" if parts[6] == "-" else parts[6]
        })
        index += 1
    return rules


def get_firewall_rules():
    success, stdout, stderr = run_script("firewall_list.sh")
    if not success:
        return False, [], stderr
    return True, parse_uci_list(stdout), ""


def get_uptime():
    try:
        with open("/proc/uptime", "r", encoding="utf-8") as file:
            seconds = int(float(file.read().split()[0]))
    except Exception:
        return "未知"

    days, remain = divmod(seconds, 86400)
    hours, remain = divmod(remain, 3600)
    minutes, _ = divmod(remain, 60)

    parts = []
    if days:
        parts.append(f"{days}天")
    if hours or days:
        parts.append(f"{hours}小时")
    parts.append(f"{minutes}分钟")
    return " ".join(parts)


def build_overview():
    timestamp, records = load_traffic_records()
    success, rules, _ = get_firewall_rules()
    avg_total = sum((item.get("avg_rate") or 0) for item in records)
    host_count = len({item.get("src_ip") for item in records if item.get("src_ip")})
    return {
        "hostname": socket.gethostname(),
        "system_time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "uptime": get_uptime(),
        "monitor_interface": MONITOR_INTERFACE,
        "system_status": "运行中",
        "traffic_timestamp": timestamp,
        "traffic_record_count": len(records),
        "avg_total_rate": avg_total,
        "active_host_count": host_count,
        "firewall_rule_count": len(rules) if success else 0
    }


class NetworkManagerHandler(BaseHTTPRequestHandler):
    server_version = "OpenWrt-Network-Manager/1.0"

    def log_message(self, fmt, *args):
        print(f"[{self.log_date_time_string()}] {fmt % args}")

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/traffic":
            self.handle_traffic()
            return
        if path == "/api/overview":
            self.handle_overview()
            return
        if path in ("/", "/index.html"):
            self.serve_static("index.html")
            return
        if path.startswith("/"):
            self.handle_static_file(path[1:])
            return

        self.send_json_response({"status": "error", "message": "接口不存在"}, 404)

    def do_POST(self):
        parsed = urlparse(self.path)
        content_length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(content_length).decode("utf-8") if content_length > 0 else "{}"

        try:
            params = json.loads(body)
        except json.JSONDecodeError:
            self.send_json_response({"status": "error", "message": "JSON 格式错误"}, 400)
            return

        if parsed.path == "/api/firewall/add":
            self.handle_firewall_add(params)
        elif parsed.path == "/api/firewall/list":
            self.handle_firewall_list()
        elif parsed.path == "/api/firewall/delete":
            self.handle_firewall_delete(params)
        elif parsed.path == "/api/firewall/clear":
            self.handle_firewall_clear()
        else:
            self.send_json_response({"status": "error", "message": "接口不存在"}, 404)

    def handle_traffic(self):
        try:
            timestamp, records = load_traffic_records()
        except FileNotFoundError:
            self.send_json_response({"status": "error", "message": "流量数据文件不存在"}, 500)
            return
        except json.JSONDecodeError:
            self.send_json_response({"status": "error", "message": "流量数据格式错误"}, 500)
            return
        except Exception as exc:
            self.send_json_response({"status": "error", "message": f"读取流量数据失败: {exc}"}, 500)
            return

        self.send_json_response({"status": "success", "timestamp": timestamp, "data": records})

    def handle_overview(self):
        try:
            self.send_json_response({"status": "success", "data": build_overview()})
        except Exception as exc:
            self.send_json_response({"status": "error", "message": f"读取概览失败: {exc}"}, 500)

    def handle_firewall_add(self, params):
        valid, message = validate_firewall_params(params)
        if not valid:
            self.send_json_response({"status": "error", "message": message}, 400)
            return

        args = [
            params["protocol"],
            params["src_ip"],
            params["dst_ip"],
            str(params.get("port", "")),
            params["action"]
        ]
        success, stdout, stderr = run_script("firewall_add.sh", args)

        if success:
            self.send_json_response({"status": "success", "message": "规则添加成功", "output": stdout})
            return

        self.send_json_response({
            "status": "error",
            "message": "规则添加失败",
            "stdout": stdout,
            "error": stderr
        }, 500)

    def handle_firewall_list(self):
        success, rules, error = get_firewall_rules()
        if success:
            self.send_json_response({"status": "success", "data": rules})
            return
        self.send_json_response({"status": "error", "message": "获取规则列表失败", "error": error}, 500)

    def handle_firewall_delete(self, params):
        section_id = params.get("section_id", "")
        if not SECTION_PATTERN.match(section_id):
            self.send_json_response({"status": "error", "message": "section_id 格式无效"}, 400)
            return

        success, stdout, stderr = run_script("firewall_delete.sh", [section_id])
        if success:
            self.send_json_response({"status": "success", "message": f"规则 {section_id} 删除成功", "output": stdout})
            return

        self.send_json_response({
            "status": "error",
            "message": f"规则 {section_id} 删除失败",
            "stdout": stdout,
            "error": stderr
        }, 500)

    def handle_firewall_clear(self):
        success, stdout, stderr = run_script("firewall_clear.sh")
        if success:
            self.send_json_response({"status": "success", "message": "规则已清空", "output": stdout})
            return

        self.send_json_response({"status": "error", "message": "清空规则失败", "error": stderr}, 500)

    def handle_static_file(self, request_path):
        file_name = os.path.basename(unquote(request_path))
        if file_name not in ALLOWED_STATIC_FILES:
            self.send_json_response({"status": "error", "message": "资源不存在"}, 404)
            return
        self.serve_static(file_name)

    def serve_static(self, file_name):
        file_path = os.path.join(FRONTEND_DIR, file_name)
        if not os.path.exists(file_path):
            self.send_json_response({"status": "error", "message": "静态资源不存在"}, 404)
            return

        content_type, _ = mimetypes.guess_type(file_path)
        content_type = content_type or "application/octet-stream"

        with open(file_path, "rb") as file:
            content = file.read()

        self.send_response(200)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(content)

    def send_json_response(self, data, status_code=200):
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


def run_server(port=8080):
    try:
        port = int(port)
        if not 1 <= port <= 65535:
            raise ValueError
    except ValueError:
        print(f"[错误] 端口必须是 1-65535 之间的整数，当前值: {port}")
        sys.exit(1)

    server = HTTPServer(("0.0.0.0", port), NetworkManagerHandler)
    host = socket.gethostbyname(socket.gethostname())

    print("=" * 56)
    print(" OpenWrt Network Manager - Backend")
    print("=" * 56)
    print(f" 项目目录 : {PROJECT_DIR}")
    print(f" 监听端口 : {port}")
    print(f" 前端地址 : http://{host}:{port}/")
    print(f" 流量接口 : http://{host}:{port}/api/traffic")
    print(f" 概览接口 : http://{host}:{port}/api/overview")
    print("=" * 56)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[停止] 服务已关闭")
    finally:
        server.server_close()


if __name__ == "__main__":
    selected_port = sys.argv[1] if len(sys.argv) > 1 else 8080
    run_server(selected_port)
