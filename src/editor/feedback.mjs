import { diagnosticField as safeField } from '../data.mjs';
import { button, entityMark, esc } from './draw.mjs';

export const messages = Object.freeze({
  E_REFRESH_CONTEXT: '当前运行环境无法隔离重测任务。请检查 Sub-Store 使用的 Node.js 版本。',
  E_ADMISSION: '订阅输出的准入模式无效。请核对输出文件的脚本参数。',
  E_AMBIGUOUS_ID: '多个节点共用同一个连接身份。请核对来源，或先预览旧方案迁移。',
  E_BACKUP_CHECK: '备份中的方案或引用未通过检查。请恢复一份已验证的完整备份。',
  E_BACKUP_PASSWORD: '密码不正确或备份已损坏，请检查后重试。',
  E_BACKUP_WEAK_PASSWORD: '请设置至少 10 个字符的备份密码。',
  E_BACKUP_CRYPTO: '无法使用浏览器加密功能，请通过 HTTPS 或 localhost 打开工作台。',
  E_BACKUP_FORMAT: '该文件不是此版本可读取的完整项目备份。请选择 ProxyFlow 导出的备份。',
  E_BACKUP_NODES: '完整备份需要本地节点 YAML 和模板。在线工作区请在 Sub-Store 中备份。',
  E_BACKUP_SIZE: '完整备份超过 3 MiB 的恢复上限。请减少离线项目数据并保留原文件。',
  E_BUNDLE_DIGEST: 'Core 的内容与同版短入口不匹配。请从同一候选包重新安装这两项。',
  E_BUNDLE_FILE: '无法读取 Core 文件。请核对短入口的 bundleFile 参数。',
  E_BUNDLE_VERSION: '短入口与 Core 的版本不匹配。请使用同一候选包中的文件。',
  E_CHAIN_BINDING_OWNER: '已有前置绑定的节点缺失或未准入。请恢复该节点或重新绑定。',
  E_CHAIN_DEFAULT_REQUIRES_BINDING: '旧方案按规则指定前置。请先迁移为逐节点的前置绑定。',
  E_CHAIN_INSTANCE_OWNER: '链式实例的原始节点缺少必要保护。请为原节点保留前置，或改用仅落地用途。',
  E_CHAIN_REBIND_REQUIRED: '更换模板后，原有受保护节点的前置需要重新确认。',
  E_CHAIN_REQUIRED: '该节点必须经过前置。请选择新的有效前置，或保留原绑定。',
  E_CHAIN_TARGET: '指定的前置不可用。请恢复该前置或更换为可用目标。',
  E_COLLECTION_FORMAT: '订阅正文不是可识别的节点 YAML 或 URI 列表。请在 Sub-Store 单独检查对应来源。',
  E_COLLECTION_INCOMPLETE: '组合有来源未返回完整节点数据。请在 Sub-Store 逐个预览来源后再试。',
  E_COLLECTION_MULTIPART: '一个来源返回多个正文。请将各远程地址拆为独立订阅。',
  E_COLLECTION_OUTPUT: '组合返回的节点结构或数量超出处理范围。请检查组合及其操作。',
  E_COLLECTION_PROXIES: '订阅 YAML 中的 proxies 列表为空或含不完整条目。请修正对应来源。',
  E_COLLECTION_PROXY_PARSE: 'Sub-Store 未能解析全部节点。请在原生预览中核对被跳过的条目。',
  E_COLLECTION_READ: 'Sub-Store 无法读取组合订阅。请逐个预览订阅来源，确认链接有效且服务器可以访问，再重试。',
  E_COLLECTION_URI: '订阅中有 URI 无法完整解析。请在原生预览中核对协议及参数。',
  E_DEPENDENCY_CYCLE: '成员或前置引用形成循环。请断开其中一处引用，再重新检查。',
  E_DNS_OUTBOUND_REFERENCE: 'DNS 选择器引用了原模板或节点数据中的出站，但该出站在编排后缺失、歧义或受保护。请检查该 DNS 选择器的绑定。',
  E_DERIVED_SOURCE: '链式线路的落地缺失或用途不允许。请修复落地或调整该线路。',
  E_DETECTOR_EXEMPT_IDS: '检测脚本的免测名单无效。请核对已保护的来源或身份配置。',
  E_DETECTOR_SAMPLE_LIMIT: '检测脚本的输入超出处理上限。请缩小该组合或使用已验证的检测流程。',
  E_DETECTOR_SCOPE: '检测脚本缺少有效的缓存作用域。请核对对应操作参数。',
  E_DUPLICATE_OR_INVALID_NAME: '组名或节点名无效、重复或占用了内置名称。请换一个唯一名称。',
  E_EDITOR_HOST_ARGUMENT: '托管参数无效。请核对订阅输出和节点快照的唯一名称。',
  E_EDITOR_HOST_CONTENT: '工作台正文与托管脚本不匹配。请安装同一候选包中的 HTML 和托管脚本。',
  E_EDITOR_HOST_ROUTE: '请从 Sub-Store 的工作台文件管理链接打开页面。',
  E_EMPTY_GROUP: '策略组没有可用成员。请调整自动条件或手动加入成员。',
  E_EMPTY_OUTPUT: '生成入口返回了空内容。请核对节点、模板和组合操作。',
  E_EMPTY_PROVIDER: '纯节点订阅 (Provider) 没有可输出的节点。请检查来源、全局筛选与节点用途。',
  E_PROVIDER_FILE_EXISTS: 'Sub-Store 中已存在同名的 Files 文件。请换一个名称后再创建。',
  E_PROVIDER_NAME_INVALID: '纯节点订阅文件名无效。请使用字母、数字、点、横线或下划线（1–64 字符）。',
  E_OVERLAY_FILE: '平台覆写文件名无效或与模板、方案、输出文件重名。请核对 overlayFile 参数。',
  E_OVERLAY_FILE_EXISTS: 'Sub-Store 中已存在同名文件（输出文件或覆写文件），已取消创建以防覆盖。请更换名称。',
  E_OVERLAY_NAME_INVALID: '输出文件名或平台覆写文件名无效。请使用字母、数字、点、横线或下划线（1–64 字符），且两者不能重名。',
  E_OVERLAY_ALIAS_LIMIT: '参考 YAML 的运行参数引用过多，超过安全解析上限。可简化这些字段的锚点和别名后再上传。',
  E_OVERLAY_OPENCLASH_DEPENDENCY: '主模板包含自定义监听器、隧道或脚本。请使用自定义平台差异来保留这些配置。',
  E_OVERLAY_FORMAT: '无法读取平台差异 YAML。请检查缩进、字段类型和文件大小。端口需在 0–65535 之间。',
  E_OVERLAY_FORBIDDEN_KEY: '安全护栏已拦截：平台覆写仅允许平台级参数，严禁修改 mode、proxies、proxy-groups、rules、proxy-providers 或 listeners。',
  E_OVERLAY_UNKNOWN_KEY: '平台覆写包含不受支持的顶层或指令字段。请仅保留标准 Mihomo 平台运行参数或 proxyflow-overlay 指令。',
  E_GEN_FETCH_EXPIRED: '后台已无法提供本次生成的 YAML。可能是缓存已过期或服务已重启，请重新生成订阅。',
  E_INSPECT_FETCH_EXPIRED: '本次刷新结果已过期，或后台服务已重启。请重新刷新订阅节点。',
  E_ENGINE_REPAIR_UNAVAILABLE: '无法核对引擎脚本备份或操作顺序。请先在 Sub-Store 检查组合脚本、位置与参数，再尝试恢复。',
  E_FILE: '文件脚本收到了不完整的输入。请核对该文件的原生操作参数。',
  E_FILTER_CONDITION: '筛选条件未填完整或不支持。请核对条件类型、运算和取值。',
  E_FILTER_LIMIT: '筛选条件层数或数量超出范围。请精简条件组。',
  E_FILTER_REGEX_UNSUPPORTED: '工作台不支持这个正则写法。请检查 RE2JS 语法。',
  E_FILTER_SOURCE: '指定来源至少需要选中一项。可以选择具体来源或切换到全部来源。',
  E_FIXTURE_EGRESS: '模拟检测拒绝访问非演练端点。请核对测试配置。',
  E_FIXTURE_TIMEOUT: '模拟检测超时。请检查隔离的演练服务。',
  E_FIXED_DYNAMIC_NODE: '旧方案不能在模板中固定引用动态节点。请把该节点加入方案，或显式迁移。',
  E_FRONT_GROUP_HEALTH_CHECK: '前置专用组必须是无健康检查的手动选择组。请修改组类型及模板探测项。',
  E_GENERATED_FILE: '响应中没有完整的订阅 YAML。请核对活动输出文件及原生脚本。',
  E_GLOBAL_GROUP_MEMBER: 'GLOBAL 由 Mihomo 管理，不能作为工作台策略组成员。请移除该引用。',
  E_GROUP_DIALER: 'Mihomo 的策略组不支持 dialer-proxy。请在节点线路上设置前置。',
  E_GROUP_FALLBACK: '策略组的空组回退无法解析为可用出站。请核对模板的 empty-fallback。',
  E_GROUP_MISSING: '方案中的策略组在当前模板中不存在。请恢复该组或调整方案引用。',
  E_GROUP_REFERENCE: '策略组引用了未找到的成员。请换成可用成员或恢复原引用。',
  E_GROUP_STRUCTURE: '策略组的结构或成员格式无效。请核对 YAML 模板。',
  E_IDENTITY_CRYPTO: '当前页面无法使用身份校验。请通过本地 HTML 或受信任的工作台链接打开。',
  E_IDENTITY_ENDPOINT: '节点的服务器或端口无法用于身份校验。请修正来源中的连接参数。',
  E_IMPORT_SIZE: '单个导入文件超过 2 MB。请缩小文件或拆分节点来源。',
  E_INPUT_INCOMPLETE: '节点输入不完整，无法可靠生成。请重新读取完整节点数据。',
  E_INPUT_KEY: '文件含有不允许的字段名。请检查导入文件的对象结构。',
  E_INPUT_LIMIT: '输入的记录数、结构深度或文件大小超出范围。请缩小输入。',
  E_INPUT_NUMBER: '数据含有无效数字。请核对输入文件中的数字字段。',
  E_INSTANCE_DIALER_REQUIRED: '链式线路需要有效前置。请选择前置后再生成。',
  E_LISTENER_FALLBACK: '监听器使用的子规则可能通过 PASS 或策略组继续匹配。请检查终点成员，或为该监听器明确设置出站。',
  E_LISTENER_PROXY: '监听器引用了不存在或受保护的出站。请检查 YAML 模板。',
  E_LISTENER_RULE: '监听器引用了不存在的子规则。请在模板中修正该名称。',
  E_LISTENERS_STRUCTURE: '监听器列表的结构无效。请核对 YAML 模板。',
  E_MANAGED_GROUP_TYPE_OR_DYNAMIC: '该组含原生动态字段，当前不能应用工作台的成员规则。请在模板中调整，或继续由 Mihomo 管理。',
  E_MIHOMO_FILE_OPERATIONS: '启用 Mihomo 校验时，订阅输出应只有同版短入口脚本。请在 Sub-Store 核对文件操作。',
  E_MIHOMO_INVALID: 'Mihomo 未通过配置校验。请在受控环境检查模板及原生字段。',
  E_MIHOMO_TIMEOUT: 'Mihomo 校验超时。请检查验证环境，再重试生成。',
  E_MIHOMO_UNAVAILABLE: '服务器无法启动 Mihomo 校验。请让部署管理员检查已配置的校验程序。',
  E_MIGRATION_BLOCKED: '迁移预览仍有阻断项。请先处理预览中的冲突。',
  E_MIGRATION_DIALER: '同一连接有不同的前置绑定。请在旧方案里确认需要保留的绑定。',
  E_MIGRATION_MEMBERSHIP: '同组同时设置了手动加入与排除。请在旧方案中解决冲突。',
  E_MIGRATION_MISSING: '对应节点尚未出现。请先恢复来源或在旧方案处理下列引用。',
  E_MIGRATION_NAMES: '同一连接有不同的显示名称。请在旧方案中保留一套命名设置。',
  E_MIGRATION_ORDER: '成员顺序有冲突。请先将重复节点调整到一起。',
  E_MIGRATION_ROLES: '同一连接有不同的节点用途。请先核对保护约束与用途设置。',
  E_MIGRATION_TAGS: '同一连接有不同的节点标签。请在旧方案中核对要保留的标签。',
  E_MIGRATION_UNBOUND: '同一连接有不同的待确认前置。请先核对实际路径。',
  E_MODE: '原生脚本的运行模式不支持。请核对文件的 mode 参数。',
  E_NATIVE_DERIVED_MEMBERSHIP: '原生全量组会纳入链式线路。请在模板中明确指定成员，或移除该全量引用。',
  E_NO_ACCEPTED_NODES: '当前没有可生成的节点。请检查来源、全局筛选和节点用途。',
  E_NOT_FIXTURE: '当前节点不属于演练用数据。请使用合成来源或移除演练操作。',
  E_NO_SNAPSHOT: '暂无上次成功生成的节点数据。请先刷新节点并生成订阅，或在 Sub-Store 预览主订阅文件。',
  E_NODE_FILE: '节点资源需要是含有效 proxies 列表的 Mihomo YAML。请检查来源文件。',
  E_NODE_STRUCTURE: '节点记录缺少协议、身份或准入字段。请重新导入该节点来源。',
  E_ONLINE_BINDING: '无法确认生成订阅所用的文件。请检查工作台和主订阅文件是否匹配，脚本版本是否一致。',
  E_ONLINE_CONFLICT: '服务器上的配置已变化，本页修改已保留。可先下载当前修改，再重新读取工作区。请勿同时在多台设备或多个窗口编辑同一工作区。',
  E_ONLINE_FILE: '无法使用关联的文件。请在 Sub-Store 核对文件名，并确认它是来源为「本地」的普通文件。',
  E_ONLINE_NETWORK: '与 Sub-Store 的连接中断。请检查网络和登录状态，再重试。',
  E_ONLINE_READBACK: '暂时无法确认是否保存成功。请关闭其他编辑页并暂停其他写入工具。先在 Sub-Store 核对方案，再决定是否重试。',
  E_ONLINE_HTTP_404: '未找到对应的 Sub-Store 资源，请核对文件和组合名称。',
  E_SECRETS_UPGRADE: '请先更新工作台及组合中的 IPLens 或联合脚本，以支持加密密钥文件。',
  E_ONLINE_HTTP_413: '上传内容过大，服务器拒绝了请求（HTTP 413）。请保留草稿，联系管理员检查 Sub-Store 的 SUB_STORE_BODY_JSON_LIMIT 和反向代理的上传限制。',
  E_ONLINE_RESPONSE: 'Sub-Store 返回了无法识别的管理响应。请核对访问入口和文件配置。',
  E_ONLINE_SIZE: 'Sub-Store 响应超过读取上限。请检查绑定文件和节点快照大小。',
  E_SNAPSHOT_TOO_LARGE: '方案和模板已正常载入。节点检测详情过多，超出工作台单次读取范围；可减少检测来源后重新刷新节点。',
  E_SNAPSHOT_NEWER: '节点数据比当前方案更新。请重新读取工作区，核对方案后再生成。',
  E_ONLINE_SNAPSHOT_FORMAT: '工作台无法识别节点快照的格式。请检查工作台和核心脚本是否为配套版本，无需重置订阅。',
  E_ONLINE_SNAPSHOT_BINDING: '节点快照与当前工作区或方案不匹配。请核对快照及订阅输出入口。',
  E_ONLINE_PROCESSING_INTERRUPTED: '请求超时或连接中断。Sub-Store 可能还在运行，请先点「立即刷新进度」，避免重复提交。',
  E_ONLINE_TIMEOUT: '等待 Sub-Store 响应超时。请检查连接，再重试当前操作。',
  E_ONLINE_INSPECT_BINDING: '独立节点刷新返回的数据与当前工作区不符。当前节点和成功快照均已保留。',
  E_ENGINE_CONFIG_FILE: '无法读取脚本指定的引擎配置。已停止处理，请核对文件名、JSON 和免测设置。',
  E_ENGINE_CONFIG_BINDING: '引擎文件绑定已变更或无法唯一确定。请检查组合中启用的脚本参数，再重新连接工作区。',
  E_ENGINE_CONFIG_NAME: '引擎配置文件名无效。请使用字母、数字、点、横线或下划线（1–64 字符）。',
  E_ENGINE_CONFIG_COLLISION: '引擎配置文件不能与当前工作区的方案、模板、快照或输出文件重名。请指定单独的本地文件名（如 pf-engine-config）。',
  E_ENGINE_CONFIG_JSON: 'Sub-Store 引擎配置文件不是合法的 JSON 对象。请核对文件内容或清空后重新保存。',
  E_ENGINE_CONFIG_SECRET_FORBIDDEN: '安全策略阻止将 API 密钥、密码或 secretsFile 写入共享引擎配置文件。请将密钥保存在独立的私有 secretsFile 中。',
  E_SECRETS_UNREADABLE: '无法读取已有密钥。请检查文件格式及组合解密密钥，原文件未覆盖。',
  E_SECRETS_INCOMPLETE: '请补齐所填来源的必填项并检查格式。未保存任何更改。',
  E_SECRETS_NO_OPERATOR: '当前 Sub-Store 组合尚未安装 ProxyFlow 资源引擎脚本，无法自动绑定密钥文件。请先在工作区设置查看安装脚本。',
  E_SECRETS_BINDING_CONFLICT: '当前组合挂载了多个不同的密钥文件名，为避免误写已停止自动保存。请先在 Sub-Store 组合脚本参数中统一 secretsFile。',
  E_SECRETS_FILE_NAME: '私有密钥文件名无效。请使用字母、数字、点、横线或下划线（1–64 字符）。',
  E_SECRETS_FILE_COLLISION: '私有密钥文件名不能与当前工作区的方案、模板、快照、输出或工作台文件重名。请换一个独立名称（如 ProxyFlow-Secrets）。',
  E_SECRETS_FILE_EXISTS_OTHER: 'Sub-Store 中已存在同名文件，为防止误覆盖已取消写入。请换一个新的私有密钥文件名。',
  E_NOTIFY_BARK_URL_INVALID: 'Bark 推送地址格式无效。请填写完整地址（例如 https://api.day.app/你的设备Key 或自建 Bark 服务地址）。',
  E_INVALID_REPO: 'GitHub 仓库名格式无效，请使用 owner/repo 形式（不得包含路径穿越字符）。',
  E_INVALID_RELEASE_TAG: 'Release 版本标签格式无效，请使用合法标签名（例如 v0.5.0）。',
  E_INVALID_ARTIFACT_NAME: '发行产物文件名无效，不得包含路径分隔符或相对路径。',
  E_INVALID_MIRROR_URL: 'GitHub 镜像地址无效，请提供完整的 http:// 或 https:// 前缀地址。',
  E_MANIFEST_VERSION: '发行清单缺少有效版本号。',
  E_MANIFEST_MISSING_ARTIFACT: '发行清单缺少必需的构建产物。请重新运行构建或核对 Release 资产。',
  E_WORKSPACE_INCOMPLETE: '工作区缺少关联的 Core、Output、Snapshot、Workbench 或组合记录，无法执行自动升级。',
  E_OUTPUT_OPERATOR_MISSING: '输出文件缺少 ProxyFlow 脚本操作，无法安全升级。',
  E_SNAPSHOT_OPERATOR_MISSING: '快照文件缺少 ProxyFlow 脚本操作，无法安全升级。',
  E_WORKBENCH_OPERATOR_MISSING: '工作台文件缺少托管脚本操作，无法安全升级。',
  E_INVALID_ENGINE_SCRIPT: '指定的引擎脚本类型无效（支持 pipeline / iplens / nodeform）。',
  E_ENGINE_LINK_URL_REQUIRED: '远程链接模式需要提供固定的 GitHub Release 仓库与标签（或显式 --engine-url）。',
  E_INVALID_PREFIX: '工作区前缀无效，请使用字母、数字、点、横线或下划线（1–64 字符）。',
  E_INVALID_PROFILE_ID: 'profileId 无效，请使用字母、数字、横线或下划线（1–64 字符）。',
  E_INVALID_COLLECTION_NAME: '组合订阅名称不能为空。',
  E_TEMPLATE_CONTENT_REQUIRED: '全新安装需要非空的 YAML 模板正文。',
  E_POLICY_CONTENT_REQUIRED: '全新安装需要非空的 Policy JSON 正文。',
  E_INVALID_ENGINE_MODE: '引擎部署模式无效（支持 preserve / script / link）。',
  E_INVALID_WORKSPACE_FILE_NAME: '派生工作区文件名超出 Sub-Store 允许格式（1–64 字符）。',
  E_INSTALL_FILE_EXISTS: 'Sub-Store 中已存在同名文件，已阻止全新安装以防误覆盖；升级既有工作区请改用 upgrade 命令。',
  E_LOCAL_DRAFT_FORMAT: '本机草稿格式无法读取。正式方案未受影响。',
  E_LOCAL_DRAFT_TEMPLATE: '所选 YAML 与暂存时的模板不一致。请重新选择原文件，暂存记录已保留。',
  E_LOCAL_DRAFT_CONFLICT: '本机草稿保存时的工作区、方案或模板基线已变化。请先核对远程内容，草稿不会自动覆盖它。',
  E_LOCAL_DRAFT_PAIR: '当前模板候选尚未写入远程文件，不能与正式方案分开保存为可恢复草稿。请导出私密模板与方案恢复包。',
  E_LOCAL_DRAFT_POLICY: '草稿含有当前版本不支持的配置字段，未写入本机存储。',
  E_LOCAL_DRAFT_SIZE: '本机草稿超过 512 KiB 上限。请减少编排数据，或导出私密工作区备份。',
  E_LOCAL_DRAFT_STORAGE: '浏览器无法安全保存本机草稿。远程方案未受影响。',
  E_PAIR_JOURNAL_FORMAT: '模板更新恢复记录无法读取。不要继续覆盖远程文件，请核对私密恢复包。',
  E_PAIR_JOURNAL_POLICY: '模板更新恢复记录中的方案不符合当前数据结构。',
  E_PAIR_BACKUP_REQUIRED: '更新前请先下载私密恢复包，并确认已保存在安全位置。',
  E_TEMPLATE_PAIR_CONTRACT: '模板和方案不能按当前标准契约安全成对更新。请先完成模板迁移并修复编排问题。',
  E_TEMPLATE_GROUP_MAP_CONFLICT: '策略组迁移关系无效或重复。请为每个旧组选择唯一的新组，并核对新组、别名、自建组和旧引用是否重名。',
  E_TEMPLATE_PAIR_UNKNOWN: '暂时无法确认模板和方案是否全部保存。请先在 Sub-Store 核对两个文件，必要时使用私密恢复包。',
  E_POLICY_CONFLICT: '同一节点的人工设置同时指定加入和排除。请保留一种设置。',
  E_POLICY_INPUT: '配置方案为空、过大或格式不正确。请选择有效的方案 JSON。',
  E_POLICY_JSON: '无法读取配置方案 JSON。请检查括号、引号及文件格式。',
  E_POLICY_PROFILE: '配置方案与文件脚本的工作区或身份版本不符。请使用对应方案。',
  E_POLICY_SCHEMA: '配置方案含有当前版本不支持或类型不符的字段。请核对方案或恢复备份。',
  E_POLICY_TEMPLATE: '配置方案绑定了另一份 YAML 模板。请加载原模板，或成对恢复模板和方案。',
  E_STANDARD_TEMPLATE_NODES: '标准模板含顶层节点。请先将节点放入独立资源，再导出标准模板。',
  E_STANDARD_NODE_PROVIDERS: '标准模板仍含节点 Provider。请核对其来源与引用，再通过模板导入完成处置。',
  E_STANDARD_TEMPLATE_MEMBERS: '模板仍含组成员。请重新导入模板，将组成员写入配置方案。',
  E_STANDARD_DYNAMIC_FIELD: '标准模板仍含原生动态成员字段。请先在模板导入中处置该字段。',
  E_STANDARD_LEGACY_MATCH: '标准方案的自动条件应写入工作台规则。请重新设置该组的旧筛选条件。',
  E_STANDARD_IMPORT_PENDING: '请到对应策略组添加成员、设置自动条件或核对原模板中未转换的内容。',
  E_STANDARD_FIXED_REFERENCE: '固定名称只可引用当前策略组或可用内置出站。请按节点身份加入物理节点。',
  E_STANDARD_EMPTY_CONFLICT: '方案的空组拒绝与模板的 empty-fallback 冲突。请在模板和方案中明确一种空组行为。',
  E_STANDARD_DNS_OUTBOUND: 'DNS 选择器引用了原模板或节点数据中的出站，但该出站在编排后缺失、歧义或受保护。请检查该 DNS 选择器的绑定。',
  E_STANDARD_RULE_PROTECTION: '受保护配置的 MATCH 目标可通过 PASS 或 PASS-RULE 继续路由，终点不确定。请在模板中明确设置终止规则；工作台保留原规则，不自动改写。',
  E_PRODUCTION_NODE: '完整连接数据缺失。请在离线项目导入原始节点 YAML，或在线显式生成。',
  E_PROFILE_ID: '工作区标识无效。请核对短入口的 profileId 参数。',
  E_PROVIDER_BYPASSES_ADMISSION: '质量准入无法验证模板里的动态 Provider。请将其来源纳入同一受检组合。',
  E_PROXYFLOW_GROUP_TYPE: 'ProxyFlow 无法安全编辑此托管策略组类型。请保留为模板原生组，或改用当前支持编排的组型。',
  E_PROVIDER_PROXY: 'Provider 的下载出站不存在或受保护。请在模板中指定允许的下载出站。',
  E_RULE_REFERENCE_UNVERIFIABLE: 'ProxyFlow 无法从此规则语法可靠提取出站引用，因此不能保证编排后引用仍有效。请保留规则并先确认目标引用，或使用已支持的规则语法。',
  E_PROVIDER_WORKBENCH_BOUNDARY: '存在全局筛选、仅前置或仅落地限制时，Mihomo 动态 Provider 的运行时成员无法应用同样的保护。请将相关来源纳入 Sub-Store 组合，并在模板改用可核对的成员引用。',
  E_PROXY_PROVIDER: '策略组引用了不存在或格式错误的 Provider。请在 YAML 模板中核对 use。',
  E_PROXY_PROVIDERS_STRUCTURE: '节点 Provider 定义的结构无效。请核对 YAML 模板。',
  E_QUALITY_EVIDENCE: '当前线路缺少有效的 IP 检测结果。请核对订阅来源和线路后重新检测。免测规则仍然生效。',
  E_QUALITY_PATH: '线路已变化，原检测结果不再适用。请恢复已检测的线路，或按原流程检测新线路后再生成。请保留免测设置。',
  E_REBIND_CONFLICT: '目标节点已有互斥的设置。请先在对应组或节点核对人工设置。',
  E_REBIND_GROUP: '请选择模板中可用的新策略组。已有托管设置的目标组需要先处理。',
  E_REBIND_REFERENCE: '当前方案已找不到旧节点的引用。请刷新配置检查。',
  E_REBIND_TARGET: '无法将旧身份安全绑定到所选节点。请使用完整快照并选择明确准入的节点。',
  E_RENAME_DIALER_AMBIGUOUS: '命名操作找到多个同名前置。请在来源中明确唯一的前置名称。',
  E_RENAME_DUPLICATE: '命名操作无法区分重复名称。请核对原始订阅中的同名节点。',
  E_RENAME_STYLE: '命名脚本的样式参数不支持。请检查命名操作设置。',
  E_RESOURCE_BINDING_AMBIGUOUS: '同一来源的多个连接匹配已有设置。请核对来源并明确要保留的节点。',
  E_RESOURCE_MEASUREMENT_CONFLICT: '相同线路同时有免测与检测记录。请在来源中核对保护设置后再生成。',
  E_RESOURCE_MIGRATION: '当前方案或节点数据无法进行身份迁移。请使用完整快照和可迁移的旧方案。',
  E_RESOURCE_MIGRATION_AMBIGUOUS: '已有设置无法对应到唯一的准入节点。请核对节点及来源后再预览迁移。',
  E_RESOURCE_NAME_AMBIGUOUS: '多个资源无法按名称区分。请在来源中修正重名。',
  E_RESOURCE_NAMES: '文件脚本的模板、方案或组合名称无效或冲突。请核对原生参数。',
  E_RESOURCE_PATH_CONFLICT: '相同连接的上游前置无法核实。请在相应来源核对前置和路径。',
  E_RESOURCE_REFERENCE_AMBIGUOUS: '模板成员或前置引用命中多个同名资源。请在来源中明确唯一名称。',
  E_RESOURCE_SCOPE_MISSING: '旧节点数据缺少所需来源身份。请更新节点并生成订阅后再试。',
  E_RESTRICTED: '当前操作受工作区权限或模式限制。请使用原生管理入口。',
  E_ROLE_CONFLICT: '同一节点同时设为仅前置和仅落地。请核对节点用途与各来源的默认用途。',
  E_ROLE_DIALER: '仅落地节点被用作前置。请为该线路选择可用前置。',
  E_ROLE_FRONT_MEMBER: '前置专用组含无法验证的成员。请选择可作为前置的节点或前置专用组。',
  E_ROLE_GROUP_MEMBER: '普通出口引用了仅供前置的成员。请移除该引用或恢复正确用途。',
  E_ROLE_NATIVE_GROUP: '原生动态组无法保证前置用途限制。请在 YAML 模板中改用可核对的成员配置。',
  E_ROLE_OWNER_MISSING: '受保护节点的身份已变化或消失。请恢复来源或确认新节点对应关系。',
  E_RULE_FALLBACK: '规则模式缺少可确认的终止 MATCH；可能继续到 Mihomo 的隐式默认出口。请在模板中明确设置预期终点。',
  E_RULE_PAYLOAD: '规则的参数结构无法可靠校验。请检查该条 YAML 规则。',
  E_RULE_PROVIDER: '规则引用了未定义的 Rule Provider。请核对 YAML 模板中的引用。',
  E_RULE_TARGET: '流量规则引用了不存在或受保护的出站。请恢复该出站或修改对应规则。',
  E_RULES_STRUCTURE: '规则、子规则或规则 Provider 的结构无效。请核对 YAML 模板。',
  E_SNAPSHOT_BINDING: '快照与订阅输出的原生参数不一致。请核对两个文件的绑定。',
  E_SNAPSHOT_OUTPUT_MISMATCH: '订阅 YAML 已返回，但无法与当前方案和最近成功节点数据核对。请重新连接，再更新节点并生成订阅。',
  E_SAVE_CHECK: '最终配置方案未通过编排检查。草稿与撤销记录仍在。',
  E_SNAPSHOT_PROFILE: '节点快照与当前方案的工作区或身份版本不同。请导入配套文件。',
  E_SOURCE_FILE: '无法读取绑定的模板或配置方案。请在 Sub-Store 核对文件及短入口参数。',
  E_SOURCE_ID: '来源名称过长或使用了保留名称。请换一个来源名称。',
  E_SOURCE_ROLE_MISSING: '有保护用途的来源已缺失。请恢复来源，或核实后调整其用途。',
  E_STATIC_BYPASSES_ADMISSION: '质量准入无法验证模板直写的代理。请将节点放入同一受检组合。',
  E_SUB_RULE_CYCLE: '子规则相互引用形成循环。请检查模板中的子规则调用。',
  E_SUB_RULE_TARGET: '规则调用了不存在的子规则。请核对模板中的名称。',
  E_TEMPLATE_ALIAS_CYCLE: 'YAML 锚点引用形成循环。请修复或展开循环引用。',
  E_TEMPLATE_GROUP_BINDING: '工作台的组无法对应当前 YAML 模板。请恢复原模板或重新应用组设置。',
  E_TEMPLATE_INPUT: '无法读取 YAML 模板输入。请核对文件大小和内容。',
  E_TEMPLATE_OBJECT: 'YAML 的顶层必须是配置对象。请检查导入文件。',
  E_TEMPLATE_SOURCES: '这份文件只有节点来源。请先在 Sub-Store 添加订阅并加入工作区组合，再刷新节点。当前模板未更改。',
  E_TEMPLATE_NODES: '未找到策略组。纯节点 YAML 请在「节点管理 → 订阅来源」导入。远程 Provider 请在 Sub-Store 管理。',
  E_TEMPLATE_RULES: '这是规则片段或规则集。请在当前模板中引用规则集，或合并规则后再预览。当前模板未更改。',
  E_TEMPLATE_RUNTIME: '只找到了运行参数。请编辑当前模板，或在「订阅输出 → 多端分发」设置平台差异。',
  E_TEMPLATE_POLICY: '这是 ProxyFlow 编排方案或备份文件，不是 YAML 模板。请在「系统设置」导入方案或恢复备份。当前模板未更改。',
  E_TEMPLATE_POLICY_ONLINE: '这是 ProxyFlow 编排方案或备份文件，不是 YAML 模板。请在「订阅输出 → 备份与迁移」恢复编排方案。当前模板未更改。',
  E_TEMPLATE_STRUCTURE: 'YAML 模板缺少有效的 proxy-groups 或节点列表结构。请核对模板文件。',
  E_TEMPLATE_MODE_STRUCTURE: '模板的 mode 必须是文本值。请检查 YAML 字段类型。',
  E_TEMPLATE_TAG: 'YAML 含有未支持的自定义标签。请去除该标签或使用普通 Mihomo YAML。',
  E_TEMPLATE_YAML: '无法解析 YAML。请核对缩进、重复字段或文档数量。',
  E_TEMPLATE_ALIAS_LIMIT: 'YAML 引用展开超限，当前模板未更改。请简化重复引用。若只需 OpenClash 管理运行参数，可直接用「多端分发」。',
  E_TUNNEL_PROXY: '隧道引用了不存在或受保护的出站。请核对 YAML 模板。',
  E_TUNNELS_STRUCTURE: '隧道列表的结构无效。请核对 YAML 模板。',
  E_UNVERIFIED_ENTRY: '前置引用含内置出站、动态成员或无法核实的节点。请选用可核对的代理节点或固定成员组。',
  E_VALIDATION_MODE: '原生校验模式无效。请核对订阅输出文件的 validation 参数。',
  W_CHAIN_NODE_MISSING: '未设前置的旧节点暂时缺失。待节点重新出现后可再次核对。',
  W_CHAIN_PATH_UNVERIFIED: '线路已变化，或前置由客户端选择。原检测结果不再适用，相关属性显示为未知。普通模式仍可生成。请保留免测设置，按需检测实际线路。',
  W_DEFAULT_SELECTED_RUNTIME: '该组由 Mihomo 运行时计算，预览无法核对默认成员。请在客户端确认实际选择。',
  W_DEFAULT_SELECTED_MISSING: '默认成员不在该组最终成员中。Mihomo 1.19.34 会改用第一个可用成员；原模板值已保留。请恢复成员或更新 default-selected。',
  W_DNS_SELECTOR_UNVERIFIED: '该 DNS 选择器不是 ProxyFlow 可确认的节点或策略组。配置已保留；目标环境会按其接口或选择器语义处理。',
  W_ENTRY_SOURCE: '未取得脚本预期的输入来源。请核对原生入口参数及绑定文件。',
  W_GROUP_REJECT_FALLBACK: '原生动态组未指定空组处理。生成时填入 REJECT，成员为空时会拒绝连接。',
  W_INSTANCE_SOURCE: '原始节点当前不可用，对应的旧链式实例未进入结果。请检查原始来源。',
  W_LINE_PAUSED: '链式线路依赖的落地或固定前置当前未出现或未生效。已自动暂停生成该线路并保留原设置，原身份恢复后自动启用。',
  W_MIHOMO: 'Mihomo 校验报告了警告。请在受控环境检查原生校验记录。',
  W_NATIVE_INSTANCE_VISIBILITY: '原生全量组可能纳入链式实例。请在客户端核对实际成员。',
  W_NODE_MISSING: '有人工设置指向暂未出现的节点。已保留设置，可在配置检查核对对应关系。',
  W_NODE_REJECTED: '有人工设置指向上游拒绝的节点。该节点保持未准入，请检查对应来源。',
  W_ROLE_OWNER_MISSING: '有用途保护设置指向暂未出现的节点身份。已暂停生效并保留原设置，可在失效配置中重绑或清理。',
  W_RESOURCE_DISPLAY_NAMES: '多个不同节点原名相同。预览为可区分的节点加了后缀，可按需调整名称。',
  W_RESOURCE_READ_ONLY: '旧方案的同来源重复连接只能参加自动规则。可在来源核对，或预览旧方案迁移。',
  W_RULE_REJECT_FALLBACK: '历史兼容策略曾自动追加 MATCH,REJECT。当前生成原样保留模板规则；若模板依赖拒绝兜底，请在 YAML 中显式写入并用目标 Mihomo 复验。',
  W_STANDARD_RULE_FALLTHROUGH: 'MATCH 目标含 PASS 或 PASS-RULE，可能继续到隐式默认出口。请核对路由；模板规则保持不变。',
  W_PROXYFLOW_GROUP_TYPE_UNVERIFIED: '该非托管策略组类型由目标内核解释。ProxyFlow 保留原组；其内部路由语义无法完整验证。',
  W_TARGET_MODE_UNVERIFIED: 'ProxyFlow 不识别此运行模式。配置已保留，兼容性及行为由目标客户端内核验证。',
  W_STANDARD_PROTECTED_GLOBAL: '按已声明的仅前置用途生成 GLOBAL，移除前置专用组与节点作为普通出口的选项。',
  W_RUN_SUMMARY_WRITE: '任务记录未保存。请在本页查看执行结果，并检查 Sub-Store 存储。',
  W_SNAPSHOT_CACHE_WRITE: 'YAML 已生成，最近成功节点数据写入失败。请检查原生存储后重试。',
  W_SNAPSHOT_NOT_ADVANCED: 'YAML 已生成，最近成功节点数据未更新。输入变动、快照超限或生成起始时间相同及更早时会跳过。已有快照会保留。',
  W_NODEFORM_EXCLUDE_ALL_CANCELLED: 'NodeForm 排除规则会删空全部节点，已自动取消本次排除并保留全部节点。',
  W_NODEFORM_EXCLUDED_REF: 'NodeForm 检测到存活节点引用了已被排除的节点，请检查链式前置设置。',
  W_NODEFORM_AMBIGUOUS_REF: 'NodeForm 检测到链式字段引用了重名节点，已保留原值以避免错绑。',
  W_NODEFORM_ARG: 'NodeForm 参数格式无效，已回退使用默认值。',
  W_NODEFORM_UNKNOWN_TAG: 'NodeForm 配置包含未定义的标准标签，已忽略该项。',
  W_NODEFORM_MULTI_CONFLICT: 'NodeForm 同一配置项同时指定多个倍率，已忽略倍率。',
  W_NODEFORM_DISABLE_AUTO: 'NodeForm 关闭自动识别包含未知类别，已忽略该项。',
  W_NODEFORM_MANUAL_KEY: 'NodeForm 人工映射使用了未知属性 Key，已忽略该项。',
  W_NODEFORM_UNKNOWN_KEY: 'NodeForm 收到未定义的参数 Key，已忽略该项。',
  I_EMPTY_GROUP_REJECT_FALLBACK: '策略组暂无成员。生成订阅时将使用 REJECT 拒绝连接，有成员后自动取消。',
  I_EMPTY_FRONT_GROUP_REJECT_FALLBACK: '前置组暂无可用成员。生成时本组只保留 REJECT，拒绝新连接。有可用成员后自动恢复。',
});

const severityName = { error: '需要处理', warning: '建议关注', info: '提示' };
const http = /^E_ONLINE_HTTP_(\d{3})$/;
const quietPreservedCodes = new Set(['W_DNS_SELECTOR_UNVERIFIED', 'W_STANDARD_PROTECTED_GLOBAL']);

export function categorizeDiagnostics(items = []) {
  const errors = [];
  const warnings = [];
  const infos = [];
  const notes = [];
  for (const item of items) {
    const severity = item.severity ?? 'error';
    if (severity === 'error') errors.push(item);
    else if (severity === 'info') infos.push(item);
    else if (quietPreservedCodes.has(item.code)) notes.push(item);
    else warnings.push(item);
  }
  return { errors, warnings, infos, notes, visible: [...errors, ...warnings, ...infos] };
}

// Only known application codes cross the HTTP boundary, never response text.
export function nativeFailure(text) {
  const matches = text.match(/\bE_[A-Z][A-Z\d_]*\b/g) ?? [];
  return matches.find(code => Object.hasOwn(messages, code));
}

export function userFailure(error, context) {
  const code = error?.name === 'TimeoutError' ? 'E_ONLINE_TIMEOUT' : error?.message;
  return { code: Object.hasOwn(messages, code) || http.test(code) ? code : 'E_OPERATION_UNKNOWN',
    severity: code === 'E_NO_SNAPSHOT' ? 'info' : 'error', context: error?.context ?? context,
    ...(typeof error?.detail === 'string' && error.detail ? { detail: error.detail } : {}),
    ...(error?.operation ? { operation: error.operation } : {}) };
}

export function feedbackText(item) {
  if (item.code === 'I_EMPTY_GROUP_REJECT_FALLBACK' && item.emptyReason === 'unconfigured') {
    return '策略组尚未添加成员。生成时会用 REJECT 拒绝连接，添加成员后自动取消。';
  }
  if (Object.hasOwn(messages, item.code)) return messages[item.code];
  const status = http.exec(item.code)?.[1];
  if (status === '403') {
    if (item.detail === 'substore-cors-origin') {
      return 'Sub-Store 拒绝了当前来源的写入请求（CORS 校验未通过）。请检查 Sub-Store 环境变量 SUB_STORE_CORS_ALLOWED_ORIGINS 是否包含当前域名，并刷新页面重试。';
    }
    if (item.detail === 'cloudflare-waf') {
      return '前置防火墙（Cloudflare WAF）拦截了本次请求（HTTP 403）。请查看 Cloudflare 安全事件日志确认命中的规则。';
    }
    if (item.detail === 'cloudflare-access') {
      return '前置认证网关（Cloudflare Access）拒绝了请求（HTTP 403）。请刷新页面重新完成身份认证后重试。';
    }
  }
  if (['401', '403'].includes(status)) return 'Sub-Store 或前置网关（如 Cloudflare Access / WAF）拒绝了请求（HTTP ' + status + '）。请刷新页面重新完成认证，或检查防火墙拦截规则。';
  if (status === '404') return 'Sub-Store 找不到对应文件。请检查文件是否存在、名称是否正确。';
  if (status) return 'Sub-Store 未完成请求。请检查相应原生文件和连接，再重试。';
  return item.severity === 'error' ? '这次操作未完成。请保存或导出当前草稿，再从对应入口重试。'
    : '收到尚无法解读的提示。可在技术详情确认提示代码。';
}

export function diagnosticHTML(items, data) {
  return items.map(item => {
    const severity = item.severity ?? 'error';
    const groupPath = /^(?:proxy-groups|groups)\.(.+)$/.exec(item.path)?.[1];
    const group = data?.groups.find(row => row.name === groupPath);
    const targetName = typeof item.detail === 'string' ? item.detail : '';
    const target = data?.byKey.get(targetName) ?? data?.activeByName?.get(targetName) ?? data?.byName.get(targetName);
    const object = safeField(group?.name ?? target?.currentName ?? target?.name ??
      (['E_ROLE_CONFLICT', 'E_RESOURCE_PATH_CONFLICT', 'E_RESOURCE_REFERENCE_AMBIGUOUS',
        'E_RESOURCE_MEASUREMENT_CONFLICT', 'E_CHAIN_TARGET', 'E_GROUP_REFERENCE',
        'E_SOURCE_ROLE_MISSING', 'W_CHAIN_PATH_UNVERIFIED', 'E_QUALITY_PATH',
        'I_EMPTY_GROUP_REJECT_FALLBACK', 'I_EMPTY_FRONT_GROUP_REJECT_FALLBACK'].includes(item.code) ? targetName : ''));
    const destination = group ?? target ?? (item.entities ?? []).map(entity => data?.byKey.get(entity.key)).find(Boolean);
    const staleLineDest = destination?.kind === 'line' && !data?.nodes?.some(n => n.key === destination.nodeId);
    const roleConflictAction = item.code === 'E_ROLE_GROUP_MEMBER' && group && targetName
      ? button('移出该引用', 'resolve-role-conflict', `${group.name}\x1f${targetName}`, 'sm') : '';
    const jump = staleLineDest
      ? button('管理失效配置', 'open-stale', destination.key, 'ghost sm')
      : ['group', 'node', 'line'].includes(destination?.kind)
        ? button('查看' + (destination.kind === 'group' ? '策略组' : '节点'), 'open', destination.key, 'ghost sm')
        : item.code === 'E_TEMPLATE_NODES'
          ? button('去导入订阅来源', 'node-sub', 'sources', 'ghost sm')
        : item.code === 'E_TEMPLATE_RUNTIME' || item.code === 'E_TEMPLATE_ALIAS_LIMIT'
          ? button('前往多端分发', 'output-tab', 'multi', 'ghost sm')
        : item.code === 'E_TEMPLATE_POLICY_ONLINE'
          ? button('前往备份与迁移', 'output-tab', 'backup', 'ghost sm')
        : item.code === 'E_ONLINE_CONFLICT'
          ? button('下载我的修改', 'export-conflict', '', 'sm') + button('重新读取', 'connect', '', 'ghost sm')
        : item.code === 'E_SNAPSHOT_NEWER'
          ? button('重新读取', 'connect', '', 'sm')
        : item.code === 'E_NO_SNAPSHOT' || item.code === 'E_TEMPLATE_POLICY' || item.code.startsWith('E_ONLINE_')
          ? button('打开工作区设置', 'view', 'settings', 'ghost sm')
          : ['E_PROVIDER_WORKBENCH_BOUNDARY', 'E_RULE_TARGET', 'E_RULE_FALLBACK', 'E_TEMPLATE_STRUCTURE', 'E_STANDARD_DNS_OUTBOUND',
            'E_STANDARD_RULE_PROTECTION', 'E_STANDARD_NODE_PROVIDERS', 'E_STANDARD_TEMPLATE_NODES', 'W_STANDARD_RULE_FALLTHROUGH',
            'W_DEFAULT_SELECTED_MISSING', 'W_DNS_SELECTOR_UNVERIFIED'].includes(item.code)
            ? button('查看 YAML 模板', 'view', 'template', 'ghost sm') : '';
    const detail = Array.isArray(item.detail)
      ? item.detail.map(safeField).filter(Boolean).join(' → ') : safeField(item.detail);
    const baseCopy = item.code === 'E_ROLE_FRONT_MEMBER' && group && target?.kind === 'line' && !target.legacy
      ? `前置专用组「${safeField(group.name)}」不能包含链式线路「${safeField(targetName)}」。请在该组的实际成员中移除线路，或在「调整分配」中取消勾选该组。`
      : item.code === 'E_ROLE_GROUP_MEMBER' && group && targetName
      ? `普通策略组「${safeField(group.name)}」包含仅供前置使用的成员「${safeField(targetName)}」。请将该成员移出本组，或调整成员用途。`
      : feedbackText(item);
    const copy = item.operation === 'refresh-nodes'
      ? (item.code === 'E_COLLECTION_READ'
        ? '无法获取订阅节点。' + (detail
          ? '请在 Sub-Store 单独预览出错来源「' + detail + '」，确认订阅有效且服务器能访问。'
          : '请在 Sub-Store 中检查组合订阅及其来源，或稍后重试。') +
          '本页已保留当前节点和未保存的修改。修复后直接点「刷新订阅节点」。'
        : `无法获取订阅节点。${baseCopy} 已保留当前节点和未保存的修改。`)
      : (item.context ? item.context + '未完成。' : '') + baseCopy;
    const end = copy.indexOf('。') + 1 || copy.length;
    return `<div class="path feedback ${severity}" data-severity="${esc(severity)}">
      <div class="feedback-main">
        <span class="small feedback-severity">${esc(severityName[severity] ?? severityName.error)}${object ? ' · ' + esc(object) : ''}</span>
        <div><b>${esc(copy.slice(0, end))}</b>${copy.slice(end) ? '<p class="feedback-detail mt1">' + esc(copy.slice(end)) + '</p>' : ''}</div>
        ${item.entities?.length ? '<div class="row wrap mt1">' + item.entities.map(entity =>
          entityMark({ ...entity, name: safeField(entity.name) })).join('') + '</div>' : ''}
        ${item.links?.length ? referencesHTML(item.links) : ''}
        <details class="small"><summary>技术详情</summary>${esc(item.code)}${item.path ? ' · ' + esc(safeField(item.path)) : ''}
        ${detail ? ' · ' + esc(detail) : ''}</details>
      </div>
      ${roleConflictAction || jump ? `<div class="row wrap">${roleConflictAction}${jump}</div>` : ''}
    </div>`;
  }).join('');
}

export const referencesHTML = links => links.map(({ action, subject }) =>
  `<div class="row wrap small"><span>${esc(action)}</span>${subject ?
    entityMark({ ...subject, name: safeField(subject.name) }) : ''}</div>`).join('');
