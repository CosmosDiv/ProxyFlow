# 第三方来源与声明

Copyright © 2026 ProxyFlow contributors.

ProxyFlow 采用 [GNU AGPL v3](LICENSE)（`AGPL-3.0-only`）开源许可，按现状提供，不附带任何担保。对应版本的完整源码随同版本发布的 `ProxyFlow-v版本号-source.zip` 一并提供。

## 上游项目与参考致谢

- **默认模板**：改编自 YYDS666 的 [YYDS Mini 中文版 v2.0.6](https://github.com/666OS/YYDS/blob/main/mihomo/config/cn/Mini_cn.yaml)，沿用上游 [GNU GPL v3](https://github.com/666OS/YYDS/blob/main/LICENSE.txt) 许可（全文见 `src/install/YYDS-LICENSE.txt` 或安装包内的 `YYDS-LICENSE.txt`）。适配过程中移除了公共凭据，将节点与策略组成员交由工作区编排，规则集改为直接引用原始地址。客户端运行时按需从 [666OS/rules](https://github.com/666OS/rules/tree/release/mihomo)、[Koolson/Qure](https://github.com/Koolson/Qure) 和 [Zephyruso/zashboard](https://github.com/Zephyruso/zashboard) 拉取规则集、图标与管理面板，发行包本身不含这些资源。
- **NodeForm**：节点命名、地区识别与词典处理源自 Node Standardizer v2.1.6。
- **IPLens**：数据契约、解析与请求适配继承自 IPQuality Next / Web4（原查询模块采用 `AGPL-3.0-only`）。网络请求格式与检测思路参考了 xykt 的 [IPQuality](https://github.com/xykt/IPQuality) 历史版本（含 [2026-09-16 基线](https://github.com/xykt/IPQuality/blob/2384a67c756eb35231f5982b34731e522be3653e/LICENSE) 与 [2026-12-09 参考版本](https://github.com/xykt/IPQuality/blob/7eb9bd0be893e9fe639afa1f0978242ddbd80309/LICENSE)），不涉及上游后续改用其他授权的主分支代码。

## 打包依赖与外部服务

- 构建产物中打包的 `yaml`、`ajv`、`fast-deep-equal`、`re2js` 的具体版本与完整许可文本，在构建时自动生成并随 `THIRD-PARTY-NOTICES.txt` 提供。
- Sub-Store、Mihomo、OpenClash 及各类第三方 IP 检测服务均由各自提供方独立维护，未随本项目分发，使用时请遵守各自的服务条款与额度限制。第三方项目与服务的提及不代表其对本项目的背书。
