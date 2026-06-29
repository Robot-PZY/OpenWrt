#!/bin/sh

sections=$(uci show firewall 2>/dev/null | \
    grep '^firewall\.@rule\[' | \
    sed 's/^firewall\.\(@rule\[[0-9]*\]\)\..*/\1/' | \
    sort -u)

count=0

for section in $sections; do
    name=$(uci -q get "firewall.${section}.name")
    case "$name" in
        web_rule_*)
            uci delete "firewall.${section}" || exit 1
            count=$((count + 1))
            ;;
    esac
done

uci commit firewall || {
    echo "Error: failed to commit firewall config" >&2
    exit 1
}

/etc/init.d/firewall reload || {
    echo "Error: firewall reload failed" >&2
    exit 1
}

echo "Cleared ${count} web-managed firewall rules"
