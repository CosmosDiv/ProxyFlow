# ProxyFlow

[![Release](https://img.shields.io/github/v/release/CosmosDiv/ProxyFlow?label=Release)](https://github.com/CosmosDiv/ProxyFlow/releases/latest)
[![License](https://img.shields.io/github/license/CosmosDiv/ProxyFlow)](LICENSE)

运行在 Sub-Store 里的可视化代理编排工作台。用来管理节点、规整命名、按需检测 IP 质量、拼装链式代理，并一键生成 Mihomo、OpenClash 和纯节点订阅。

全部功能依托现有的 Sub-Store 运行，不需要额外部署新服务；配置保存后，即使关闭工作台页面，主订阅也能照常更新。

<p>
  <img src="docs/images/workbench-groups.png" alt="ProxyFlow 策略组编排界面" width="100%">
</p>
<p>
  <img src="docs/images/workbench-nodes.png" alt="ProxyFlow 节点管理与 IP 体检报告" width="100%">
</p>

## 主要功能

- **策略组可视化编排**：自带开箱即用的默认模板，也支持导入自己的 YAML；按地区、协议或 IP 质量自动匹配节点，支持手动微调顺序。
- **节点自动命名**：整理杂乱的机场节点名称，自动识别地区、倍率与常见线路标签。
- **按需 IP 质量检测**：默认关闭，开启后可用免费源或自定义官方 API 检测出口 IP、家宽/机房属性与风险评级，并按纯净度全局筛选。
- **链式代理编排**：点选前置节点（或前置策略组）与落地节点，即可组合成链式线路并分配到任意策略组。
- **多端订阅输出**：同一套配置可输出 Mihomo 主订阅、OpenClash 托管配置和纯节点列表，搭配 Sub-Store 支持定时同步与 Bark 推送通知。
- **工作区备份与一键升级**：支持打包备份模板与编排方案（可选密码加密带走 API 密钥），后续在工作台内即可检查更新。

## 快速开始

### 1. 下载安装文件

前往 [Releases 页面](https://github.com/CosmosDiv/ProxyFlow/releases/latest)，只下载 **`ProxyFlow-Install.json`** 这一个文件。

> Release 列表里其余的 `.js`、`.html` 和 `.json` 供在线安装与自动升级使用，普通用户不用手动下载。

### 2. 导入到 Sub-Store 并打开安装程序

1. 打开 Sub-Store，进入底部的 **文件** 页，点左上角 **＋** → **导入**，选择刚下载的 `ProxyFlow-Install.json`。
   > ⚠️ 请从「文件」页导入，不要点成「我的 → 手动管理 → 恢复」（那是整库覆盖恢复）。
2. 导入后在文件列表找到「ProxyFlow 安装程序」，点击卡片右侧的 **复制链接** 图标（双重叠方块，**不要点旁边的分享图标**）。
3. 把复制的链接粘贴到同一浏览器的新标签页打开，进入安装向导。

<p>
  <img src="docs/images/install-substore-guide.png" alt="Sub-Store 导入安装程序与复制普通文件链接操作示意" width="100%">
</p>

### 3. 选择订阅并完成在线安装

1. 在安装向导页勾选已有订阅，或直接在页面里添加新订阅。
2. 确认工作区名称后，点击 **在线安装**。程序会自动拉取并校验所需组件，创建独立的组合订阅和工作区文件，不会动你原有的订阅和设置。

### 4. 进入工作台并使用

安装完成后点击 **进入工作台**，即可开始调整策略组、节点命名或导入自己的 YAML 模板（以后想重新打开工作台，也是在 Sub-Store「文件」页点 `ProxyFlow-Workbench` 的 **复制链接** 图标）。

保存并生成订阅后，将 Sub-Store 文件列表中的 **`ProxyFlow-Output`** 链接填入 Mihomo / Clash 客户端即可使用。确认正常后，可以删掉刚才导入的「ProxyFlow 安装程序」，保留其余 `ProxyFlow-*` 文件。

<details>
<summary><strong>无法直连 GitHub 或需要手动安装？</strong></summary>

- **本地包安装**：从同一版本的 `ProxyFlow-v版本号.zip` 中解压出 `ProxyFlow-Install.json` 和 `ProxyFlow-Offline.pfpack`。导入 JSON 打开安装页后，展开「改用本地安装包」，选中 `.pfpack` 即可完成本地安装。
- **手动安装**：如果 Sub-Store 前端没有文件导入入口，可直接用浏览器打开安装包里的 `手动安装.html`，按页面指引逐项复制创建。

</details>

## 日常使用

- **后台生成与刷新**：看到「可关闭此页」后，可以关掉工作台。用同一浏览器重新打开原工作区，会自动查询这次任务。完成后的临时结果最多保留 10 分钟，服务重启可能中断任务。保存配置、升级程序和下载 OpenClash 文件时，请保持页面打开。
- **默认模板与自定义 YAML**：新工作区默认使用 [YYDS Mini 中文版](https://github.com/666OS/YYDS) 适配模板（国内直连、混合端口 `7893`、Fake-IP DNS、TUN 默认关闭；首次运行 Mihomo 会联网拉取规则集和 Zashboard 面板）。你随时可以在「YAML 模板」页导入自己的配置。
- **IP 检测与密钥管理**：新装默认关闭 IP 检测，不影响正常编排和生成订阅。需要时可在「命名与检测 → IP 质量检测」开启；官方 API 密钥与 Bark 推送地址会单独加密存放在私有密钥文件中。
- **工作区备份与迁移**：在「订阅输出 → 备份与迁移」可导出完整的工作区备份（含 YAML 模板与编排方案，可选密码加密带走 API 密钥和 Bark 通知），方便重装或迁移到新工作区。 备份和导出文件名会附上本地日期和时间，例如 `ProxyFlow-Workspace-20270102-153000.json`。
- **撤销编辑**：点工作台底部的「撤销」，或按 Ctrl / ⌘ + Z，可撤销本页最近 10 步编排修改。已保存的远端文件不会随之改变。
- **版本升级**：在「系统设置 → 版本与升级」点击「检查新版本」，工作台会从官方 GitHub 仓库获取更新，保留配置、模板和密钥。升级前建议备份 Sub-Store 并暂停定时同步。安装指定版本时，请使用该版本发布页的安装文件新建工作区。

## 工作区文件说明

| 文件名 | 作用 |
|---|---|
| `ProxyFlow-Workbench` | 可视化工作台入口（复制普通文件链接打开） |
| `ProxyFlow-Output` | 主订阅输出（填入客户端或用于定时同步） |
| `ProxyFlow-Template`、`ProxyFlow-Policy` | 你的 YAML 模板与编排方案 |
| `ProxyFlow-Core`、`ProxyFlow-Snapshot` | 运行核心与节点快照（升级时自动更新） |
| `ProxyFlow-Secrets` 等 | 按需自动创建的私有密钥文件或多端输出文件 |

## 常见问题

<details>
<summary><strong>支持哪些环境与客户端？</strong></summary>

- 服务端：Sub-Store `2.44+`、Node.js `22+`，需要支持管理本地文件、组合、脚本以及自定义 HTML 响应。
- 客户端：Mihomo（Clash Meta）、OpenClash，以及任意支持读取纯节点订阅的客户端。

</details>

<details>
<summary><strong>打开工作台看到源码/纯文本，或保存时报错 413？</strong></summary>

- **显示源码或触发下载**：先确认复制的是**普通文件链接**（而非临时分享链接），再检查 Sub-Store 部署环境是否允许脚本自定义 HTML 响应。
- **写入或整库恢复报 413**：说明请求体积超过了反向代理或 Sub-Store 默认的 1 MiB 请求体限制。适当调大反代上传限制和环境变量 `SUB_STORE_BODY_JSON_LIMIT`（例如 `5mb`）即可。

</details>

<details>
<summary><strong>可以离线编辑吗？</strong></summary>

可以。解压安装包后直接用浏览器打开 `runtime/editor.html`，即可离线导入模板、快照或备份文件进行编辑；在线同步与一键升级需通过 Sub-Store 内的工作台入口进行。

</details>

<details>
<summary><strong>隐私与安全提醒</strong></summary>

- 工作台链接、安装程序链接和 Sub-Store 管理路径都属于管理入口，请勿分享给他人。
- 个人 YAML 模板、订阅链接、密钥文件和整库备份可能包含敏感信息，请妥善保管，切勿上传到公开仓库。
- 开启 IP 质量检测后，所选的第三方检测服务会收到节点出口 IP，请按需开启并留意各服务的额度与使用条款。

</details>

<details>
<summary><strong>从源码构建（开发者）</strong></summary>

需要 Node.js `>= 22.3`、npm、tar 和 Python 3：

```bash
npm ci
npm test
npm run package
```

构建产物输出在 `dist/` 目录，包含快捷安装入口 `ProxyFlow-Install.json`、本地包 `ProxyFlow-Offline.pfpack` 与备用 `install.html`。

</details>

## 开源协议与致谢

本项目基于 [GNU AGPL-3.0](LICENSE) 开源，各版本完整对应源码随对应 Release 的 `ProxyFlow-v版本号-source.zip` 提供。

- 历史更新记录：[CHANGELOG.md](CHANGELOG.md)
- 上游致谢与第三方声明：[NOTICE.md](NOTICE.md)
