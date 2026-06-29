#!/bin/sh

set -eu

if [ "${1:-}" = "" ]; then
    echo "Usage: $0 <immortalwrt-sdk-dir>" >&2
    exit 1
fi

SDK_DIR=$1
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

if [ ! -d "$SDK_DIR/staging_dir" ]; then
    echo "Error: staging_dir not found under $SDK_DIR" >&2
    exit 1
fi

TOOLCHAIN_BIN=$(find "$SDK_DIR/staging_dir" -type f -path "*/toolchain-*/bin/*openwrt-linux-musl-gcc" | head -n 1)
TARGET_DIR=$(find "$SDK_DIR/staging_dir" -maxdepth 1 -type d -name "target-*" | head -n 1)

if [ -z "$TOOLCHAIN_BIN" ] || [ -z "$TARGET_DIR" ]; then
    echo "Error: failed to locate SDK toolchain or target staging dir" >&2
    exit 1
fi

echo "Using compiler: $TOOLCHAIN_BIN"
echo "Using target dir: $TARGET_DIR"

cd "$SCRIPT_DIR"
make clean
make \
    CC="$TOOLCHAIN_BIN" \
    CPPFLAGS="-I$TARGET_DIR/usr/include" \
    LDFLAGS="-L$TARGET_DIR/usr/lib" \
    LDLIBS="-lpcap -lpthread"

echo ""
echo "Build finished:"
ls -l "$SCRIPT_DIR/traffic_monitor"
