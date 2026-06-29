# 在 Ubuntu / WSL 里为红米 AC2100 编译 `mipsel_24kc` 版 `traffic_monitor`

这份说明适用于 **MIPS 架构** 的 ImmortalWrt / OpenWrt 路由器（示例：Redmi Router AC2100）。

- 设备：`Xiaomi Redmi Router AC2100`
- 系统：`ImmortalWrt 23.05.3`
- 目标平台：`ramips/mt7621`
- 架构：`mipsel_24kc`

目标是编译出路由器可运行的：

```text
<PROJECT_DIR>/c_monitor/traffic_monitor
```

不是重新做整机固件，而是单独把 `traffic_monitor` 编译成正确架构的二进制。

## 1. 准备 Ubuntu / WSL

建议在：

- Ubuntu 虚拟机
- WSL Ubuntu

中执行下面步骤。

先安装基础工具：

```bash
sudo apt update
sudo apt install -y build-essential wget tar xz-utils file findutils
```

## 2. 下载 ImmortalWrt SDK

创建工作目录：

```bash
mkdir -p ~/immortalwrt-ac2100
cd ~/immortalwrt-ac2100
```

下载与你这台路由器一致的 SDK：

```bash
wget https://downloads.immortalwrt.org/releases/23.05.3/targets/ramips/mt7621/immortalwrt-sdk-23.05.3-ramips-mt7621_gcc-12.3.0_musl.Linux-x86_64.tar.xz
```

解压：

```bash
tar -xf immortalwrt-sdk-23.05.3-ramips-mt7621_gcc-12.3.0_musl.Linux-x86_64.tar.xz
```

进入 SDK：

```bash
cd immortalwrt-sdk-23.05.3-ramips-mt7621_gcc-12.3.0_musl.Linux-x86_64
```

## 3. 准备 SDK 的包索引

```bash
./scripts/feeds update -a
./scripts/feeds install -a
```

## 4. 先把 `libpcap` 编进 SDK 的 staging 目录

`traffic_monitor.c` 依赖：

- `pcap.h`
- `libpcap`
- `pthread`

其中 `pthread` 属于工具链自带运行时，`libpcap` 需要确保 SDK 目标目录里有头文件和库。

先编译 `libpcap`：

```bash
make package/libpcap/compile V=s
```

如果你想确认头文件和库是否已经到位，可以执行：

```bash
find staging_dir -path "*/usr/include/pcap.h"
find staging_dir -path "*/usr/lib/libpcap.so*"
```

## 5. 获取项目源码

将本仓库克隆或复制到 Ubuntu / WSL，例如：

```bash
mkdir -p ~/projects
git clone <your-repo-url> ~/projects/openwrt-network-manager
```

若从 Windows 共享目录复制，请确保路径在 WSL 中可访问。

## 6. 使用仓库内置脚本交叉编译

项目里已经补好了一个脚本：

```text
c_monitor/build_for_ac2100.sh
```

进入项目目录：

```bash
cd ~/projects/openwrt-network-manager/c_monitor
chmod +x build_for_ac2100.sh
```

执行编译：

```bash
./build_for_ac2100.sh ~/immortalwrt-ac2100/immortalwrt-sdk-23.05.3-ramips-mt7621_gcc-12.3.0_musl.Linux-x86_64
```

这个脚本会自动：

1. 在 SDK 的 `staging_dir` 里查找交叉编译器
2. 查找目标平台的头文件和库目录
3. 调用 `make` 编译 `traffic_monitor`

## 7. 手动编译方式

如果你不想用脚本，也可以手动编译。

先进入项目的 `c_monitor` 目录：

```bash
cd ~/projects/openwrt-network-manager/c_monitor
```

查找 SDK 里的编译器：

```bash
SDK=~/immortalwrt-ac2100/immortalwrt-sdk-23.05.3-ramips-mt7621_gcc-12.3.0_musl.Linux-x86_64
TOOLCHAIN_GCC=$(find "$SDK/staging_dir" -type f -path "*/toolchain-*/bin/*openwrt-linux-musl-gcc" | head -n 1)
TARGET_DIR=$(find "$SDK/staging_dir" -maxdepth 1 -type d -name "target-*" | head -n 1)

echo "$TOOLCHAIN_GCC"
echo "$TARGET_DIR"
```

然后执行：

```bash
make clean
make \
  CC="$TOOLCHAIN_GCC" \
  CPPFLAGS="-I$TARGET_DIR/usr/include" \
  LDFLAGS="-L$TARGET_DIR/usr/lib" \
  LDLIBS="-lpcap -lpthread"
```

## 8. 验证编译结果

编译完成后，在 Ubuntu / WSL 里执行：

```bash
file traffic_monitor
```

期望输出里应包含类似：

```text
ELF 32-bit LSB executable
MIPS
MIPS32 rel2
```

只要确认它是 MIPS 架构，不再是 `x86-64`，方向就是对的。

## 9. 上传到路由器覆盖旧文件

在 Windows 或 Ubuntu 中把新编译的文件上传到路由器：

```bash
scp -O traffic_monitor root@192.168.1.1:/root/openwrt-network-manager/c_monitor/
```

登录路由器：

```bash
ssh root@192.168.1.1
```

赋权：

```sh
chmod +x /root/openwrt-network-manager/c_monitor/traffic_monitor
```

## 10. 在路由器上启动监控程序

```sh
cd /root/openwrt-network-manager
./scripts/run_monitor.sh br-lan
```

如果程序正常运行，就不会再出现：

```text
syntax error: unexpected "|"
```

## 11. 联调方式

建议开两个 SSH 窗口：

窗口 1：后端

```sh
cd /root/openwrt-network-manager
./scripts/run_server.sh 8090
```

窗口 2：监控

```sh
cd /root/openwrt-network-manager
./scripts/run_monitor.sh br-lan
```

电脑浏览器访问：

```text
http://192.168.1.1:8090
```

再在电脑上制造一点流量，例如：

```bat
ping 192.168.1.1 -t
```

此时页面中的流量趋势和记录应开始变化。

## 12. 常见问题

### 12.1 报 `pcap.h: No such file or directory`

说明 SDK 里还没有准备好 `libpcap` 头文件。

重新执行：

```bash
make package/libpcap/compile V=s
```

### 12.2 报 `cannot find -lpcap`

说明目标库目录里没有 `libpcap`。

同样先执行：

```bash
make package/libpcap/compile V=s
```

### 12.3 路由器上仍然提示 `syntax error: unexpected "|"`

说明你上传的仍然不是正确的 MIPS 二进制，可能是：

- 上传错文件
- 没覆盖旧文件
- 编译结果仍然是宿主机架构

重新用 `file traffic_monitor` 检查宿主机上的编译产物，再重新上传。

### 12.4 页面能开但没有流量

优先排查：

1. `run_monitor.sh` 是否成功启动
2. 监听接口是否仍是 `br-lan`
3. `data/traffic.json` 是否被持续更新

## 13. 最终目标

完成后，你的项目结构不需要改 UI，只需要把流量监控程序替换成正确架构版本：

- 前端 UI 继续由路由器提供
- Python 后端继续运行在路由器上
- `traffic_monitor` 负责写入 `data/traffic.json`
- 电脑浏览器访问 `http://192.168.1.1:8090` 查看你自己的界面
