# 红米 AC2100 ImmortalWrt 部署步骤

> 可选设备指南：适用于 MIPS 架构路由器（如 Redmi Router AC2100 + ImmortalWrt 23.05.x）。

## 适用环境

| 项目 | 说明 |
|------|------|
| 路由器 | Redmi Router AC2100 |
| 系统 | ImmortalWrt 23.05.3（或兼容的 23.05.x） |
| 管理地址 | `192.168.1.1`（以实际为准） |
| SSH | `root@<ROUTER_IP>` |
| 依赖 | `python3`、`fw4` / `nft`、`libpcap` 运行时 |
| 监听接口 | 建议 `br-lan` |

## 1. 连接路由器

1. 将电脑连接到路由器局域网（有线或 Wi-Fi）。
2. SSH 登录：

```bash
ssh root@192.168.1.1
```

## 2. 上传项目

由于路由器默认使用 Dropbear，`scp` 需要加 `-O`：

```bash
scp -O -r . root@192.168.1.1:/root/openwrt-network-manager/
```

上传后登录并赋权：

```bash
ssh root@192.168.1.1
cd /root/openwrt-network-manager
chmod +x scripts/*.sh
```

## 3. 启动后端并访问页面

先只启动后端，确认页面正常：

```sh
cd /root/openwrt-network-manager
./scripts/run_server.sh 8080
```

电脑浏览器访问：

```text
http://192.168.1.1:8080
```

如果能看到 **OpenWrt Network Manager** 页面，说明前端和 Python 后端已正常运行。

## 4. 测试防火墙功能

推荐先做最简单的 ICMP 测试：

- 协议：`ICMP`
- 源地址：电脑在该路由器下的地址，例如 `192.168.1.2`
- 目的地址：`192.168.1.1`
- 动作：`DROP` 或 `REJECT`

测试流程：

1. 在电脑上先执行 `ping 192.168.1.1`
2. 在页面防火墙模块添加规则
3. 再次执行 `ping 192.168.1.1`
4. 删除规则后再次测试恢复

## 5. 部署流量监控程序

AC2100 架构为 `ramips/mt7621`（`mipsel_24kc`），不能直接使用 x86_64 编译产物，需交叉编译。详见 [compile-traffic-monitor-ac2100.md](compile-traffic-monitor-ac2100.md)。

在路由器上检查二进制架构：

```sh
file /root/openwrt-network-manager/c_monitor/traffic_monitor
```

若不是 `MIPS` / `mipsel_24kc`，请重新交叉编译后上传覆盖。

## 6. 启动流量监控

```sh
cd /root/openwrt-network-manager
./scripts/run_monitor.sh br-lan
```

数据写入：`/root/openwrt-network-manager/data/traffic.json`

## 7. 联调顺序建议

1. 先确认页面能打开
2. 先验证防火墙功能
3. 再验证流量监控程序
4. 最后配置自启动

## 8. 自启动（可选）

确认一切正常后，可加入 `/etc/rc.local`：

```sh
/root/openwrt-network-manager/scripts/run_monitor.sh br-lan >/tmp/owrt-monitor.log 2>&1 &
/root/openwrt-network-manager/scripts/run_server.sh 8080 >/tmp/owrt-server.log 2>&1 &
exit 0
```

## 9. 常见问题

1. `traffic_monitor` 架构不匹配 → 按交叉编译文档重新构建
2. 路由器无外网 → 提前在 SDK 中编译好依赖
3. 防火墙规则看似无效 → 检查源/目的 IP 是否填写正确
