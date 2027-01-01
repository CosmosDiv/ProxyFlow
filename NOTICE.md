# ProxyFlow 来源与声明

Copyright © 2026 ProxyFlow contributors. ProxyFlow 使用 [GNU AGPL 第 3 版](LICENSE)（AGPL-3.0-only）。完整源码随同版本的 source.zip 提供。

ProxyFlow 集成 NodeForm、IPLens 和 Sub-Store 原生文件工作台。2026 年 12 月的改动包括组合脚本、数据映射、缓存、策略编排、可视化编辑与安装升级流程。程序按现状提供，无任何担保。第三方项目与服务不代表对 ProxyFlow 的背书。

- 默认模板改编自 YYDS666 的 [YYDS Mini 中文版 v2.0.6](https://github.com/666OS/YYDS/blob/main/mihomo/config/cn/Mini_cn.yaml)。模板沿用[上游 GPL 第 3 版许可](https://github.com/666OS/YYDS/blob/main/LICENSE.txt)，许可全文见安装包的 YYDS-LICENSE.txt 或源码的 src/install/YYDS-LICENSE.txt。2026 年 12 月 28 日，ProxyFlow 将节点和策略组成员交由工作区编排，省略公共凭据，改用规则集的原始文件地址。客户端按需从 [666OS/rules](https://github.com/666OS/rules/tree/release/mihomo)、[Koolson/Qure](https://github.com/Koolson/Qure) 和 [Zephyruso/zashboard](https://github.com/Zephyruso/zashboard) 加载规则集、图标和管理面板，安装包不含这些资源。
- NodeForm 源自 Node Standardizer v2.1.6 的命名、地区识别与词典处理。
- IPLens 继承 IPQuality Next P1–P3 和 Web4 的数据契约、解析和请求适配。旧查询模块带有 AGPL-3.0-only 标识。网络请求格式和检测思路参考了 xykt 的 [IPQuality](https://github.com/xykt/IPQuality) 历史版本，含 [2026-09-16 基线及许可证](https://github.com/xykt/IPQuality/blob/2384a67c756eb35231f5982b34731e522be3653e/LICENSE) 和 [2026-12-09 参考版本](https://github.com/xykt/IPQuality/blob/7eb9bd0be893e9fe639afa1f0978242ddbd80309/LICENSE)。上游作者为 xykt。此项声明不涉及后来改用其他授权的主分支代码。
- 运行文件中使用的 yaml、Ajv、fast-deep-equal、RE2JS 的版本和许可文本随 THIRD-PARTY-NOTICES.txt 提供，源码构建时从锁定依赖生成。
- Sub-Store、Mihomo、OpenClash 和第三方查询服务分别由各自的提供方维护，未随本包分发。请遵守所选服务的自动化使用、额度、归属与隐私要求。
