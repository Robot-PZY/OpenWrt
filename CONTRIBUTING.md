# Contributing

感谢你对 OpenWrt Network Manager 的关注！

## 报告问题

请通过 Issue 描述：

- OpenWrt / ImmortalWrt 版本与设备型号
- 复现步骤与期望行为
- 相关日志（`run_server.sh`、`run_monitor.sh` 输出）

## 提交 Pull Request

1. Fork 本仓库并创建功能分支
2. 保持改动聚焦，遵循现有代码风格
3. 若修改 API 或部署流程，请同步更新 `README.md`
4. 提交 PR 并说明变更动机与测试方式

## 代码风格

- **Python**：与 `backend/server.py` 保持一致，使用标准库优先
- **Shell**：`#!/bin/sh`，对变量加引号，错误时 `exit 1`
- **C**：遵循 `traffic_monitor.c` 现有注释与命名习惯

## 安全相关

若发现安全漏洞，请勿在公开 Issue 中披露细节，可通过仓库维护者私下联系。
