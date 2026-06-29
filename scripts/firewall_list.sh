#!/bin/sh

echo "SECTION_ID|NAME|TARGET|PROTO|SRC_IP|DEST_IP|PORT"

sections=$(uci show firewall 2>/dev/null | \
    grep '^firewall\.@rule\[' | \
    sed 's/^firewall\.\(@rule\[[0-9]*\]\)\..*/\1/' | \
    sort -u)

for section in $sections; do
    name=$(uci -q get "firewall.${section}.name")

    case "$name" in
        web_rule_*)
            target=$(uci -q get "firewall.${section}.target")
            proto=$(uci -q get "firewall.${section}.proto")
            src_ip=$(uci -q get "firewall.${section}.src_ip")
            dest_ip=$(uci -q get "firewall.${section}.dest_ip")
            dest_port=$(uci -q get "firewall.${section}.dest_port")
            echo "${section}|${name}|${target:-ACCEPT}|${proto:-tcp}|${src_ip:-0.0.0.0}|${dest_ip:-0.0.0.0}|${dest_port:--}"
            ;;
    esac
done
