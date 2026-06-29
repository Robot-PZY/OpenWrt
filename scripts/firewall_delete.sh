#!/bin/sh

SECTION_ID="$1"

if [ -z "$SECTION_ID" ]; then
    echo "Usage: $0 <section_id>" >&2
    exit 1
fi

case "$SECTION_ID" in
    @rule\[*\]) ;;
    *)
        echo "Error: invalid section id: $SECTION_ID" >&2
        exit 1
        ;;
esac

RULE_NAME=$(uci -q get "firewall.${SECTION_ID}.name")
if [ -z "$RULE_NAME" ]; then
    echo "Error: rule section not found: $SECTION_ID" >&2
    exit 1
fi

case "$RULE_NAME" in
    web_rule_*) ;;
    *)
        echo "Error: refusing to delete non-web rule: $RULE_NAME" >&2
        exit 1
        ;;
esac

uci delete "firewall.${SECTION_ID}" || {
    echo "Error: failed to delete $SECTION_ID" >&2
    exit 1
}

uci commit firewall || {
    echo "Error: failed to commit firewall config" >&2
    exit 1
}

/etc/init.d/firewall reload || {
    echo "Error: firewall reload failed" >&2
    exit 1
}

echo "Rule deleted successfully: ${SECTION_ID} (${RULE_NAME})"
