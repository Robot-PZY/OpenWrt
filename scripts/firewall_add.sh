#!/bin/sh

PROTOCOL="$1"
SRC_IP="$2"
DST_IP="$3"
PORT="$4"
ACTION="$5"

if [ -z "$PROTOCOL" ] || [ -z "$SRC_IP" ] || [ -z "$DST_IP" ] || [ -z "$ACTION" ]; then
    echo "Usage: $0 <protocol> <src_ip> <dst_ip> [port] <action>" >&2
    echo "protocol: tcp | udp | icmp" >&2
    echo "action: accept | reject | drop" >&2
    exit 1
fi

if [ "$PROTOCOL" != "icmp" ] && [ -z "$PORT" ]; then
    echo "Error: TCP/UDP rules require a destination port" >&2
    exit 1
fi

TARGET=$(echo "$ACTION" | tr 'a-z' 'A-Z')
RULE_NAME="web_rule_$(date +%s)"
SECTION_ID=$(uci add firewall rule) || {
    echo "Error: failed to create firewall rule section" >&2
    exit 1
}

LAN_IP=$(uci -q get network.lan.ipaddr)
if [ -z "$LAN_IP" ]; then
    LAN_IP=$(ip -4 addr show br-lan 2>/dev/null | awk '/inet / {print $2}' | cut -d/ -f1 | head -n 1)
fi

uci set "firewall.${SECTION_ID}.name=${RULE_NAME}"
uci set "firewall.${SECTION_ID}.src=lan"
uci set "firewall.${SECTION_ID}.proto=${PROTOCOL}"
uci set "firewall.${SECTION_ID}.src_ip=${SRC_IP}"
uci set "firewall.${SECTION_ID}.dest_ip=${DST_IP}"
uci set "firewall.${SECTION_ID}.target=${TARGET}"
uci set "firewall.${SECTION_ID}.family=ipv4"
uci set "firewall.${SECTION_ID}.enabled=1"

# If the destination is not the router LAN IP, treat it as forwarded traffic to WAN.
if [ -n "$LAN_IP" ] && [ "$DST_IP" != "$LAN_IP" ]; then
    uci set "firewall.${SECTION_ID}.dest=wan"
fi

if [ "$PROTOCOL" != "icmp" ]; then
    uci set "firewall.${SECTION_ID}.dest_port=${PORT}"
fi

uci commit firewall || {
    echo "Error: failed to commit firewall config" >&2
    exit 1
}

/etc/init.d/firewall reload || {
    echo "Error: firewall reload failed" >&2
    exit 1
}

echo "Rule added successfully"
echo "name: ${RULE_NAME}"
echo "section: ${SECTION_ID}"
echo "proto: ${PROTOCOL}"
echo "src_ip: ${SRC_IP}"
echo "dst_ip: ${DST_IP}"
echo "dest_zone: $(uci -q get "firewall.${SECTION_ID}.dest" 2>/dev/null || echo input)"
echo "port: ${PORT:--}"
echo "target: ${TARGET}"
