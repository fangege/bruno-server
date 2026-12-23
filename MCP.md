# 外部 Agent 操作 Bruno Web

已经接入 MCP 的 Agent 可直接阅读 [使用手册](docs/AGENT_GUIDE.md)，按 [示例流程](docs/AGENT_GUIDE.md#跑通一套示例) 练习导入、接口串联与测试断言。本文侧重部署、授权及工具配置。

## 远程接入（Streamable HTTP）

在部署节点运行一个 Bruno Web 进程即可提供 /mcp。外部 Agent 只需支持 Streamable HTTP，无需安装 Node.js、复制项目或配置数据库。所有客户端使用同一套集合。当前为无状态模式，不提供旧版 /sse 端点。直接用浏览器 GET 打开 /mcp 会返回 405，这是预期行为。

### 节点配置

在项目目录使用 Node.js 24 执行 `npm ci`。按 README 设置 DB_DSN 和 BRUNO_SECRET_KEY。升级时复用原密钥。以下为可信内网部署示例，可在节点的环境变量或 .env.local 中配置，保存后执行 `npm start`。

```dotenv
PORT=3100
BRUNO_MCP_HOST=0.0.0.0
BRUNO_MCP_WRITE=1
```

- 默认 BRUNO_MCP_HOST 为 127.0.0.1，改为 0.0.0.0 后可通过部署节点任意 IPv4 网卡上的可达地址连接。未配置 BRUNO_WEB_ORIGIN 时 Web 页面和 /api 限回环地址。Docker 部署使用独立 Web 密码和 MCP 令牌，详见 [部署说明](./README.md)。
- 不设 BRUNO_MCP_TOKEN 时所有能访问该端口的 Agent 都有相同权限。只在可信网络内使用此方式，并限制防火墙来源。BRUNO_MCP_WRITE 默认 0，仅提供查询。设为 1 可在各工作区创建和修改数据。此项不会开启请求执行。
- 如需共享凭据，在节点设置 BRUNO_MCP_TOKEN，客户端传 Authorization 请求头，值为 Bearer 加空格和令牌。跨不可信网络时使用 HTTPS，仅将 /mcp 路径转发到本机 3100 端口。已有 HTTPS 反向代理在同一节点时可保留默认回环监听。
- 标准 Agent 通常不会发送 Origin。带 Origin 的客户端需要将其页面来源加入 BRUNO_MCP_ALLOWED_ORIGINS，例如 https://agent.example.org，可用英文逗号分隔，不能带路径。该项与请求代理的 ALLOWED_ORIGINS 不同。
- 远程模式下写入、执行许可在服务节点上配置，客户端设置环境变量无法提升权限。stdio 模式下这些许可仍在各自的客户端进程设置。

### Agent 配置

将示例地址替换成节点实际 IP 或域名。Codex 可使用 [TOML](./mcp.remote.example.toml) 或以下命令。已配置同名 stdio 服务时，可改用 bruno-remote 作为名称。

```sh
codex mcp add bruno-remote --url http://bruno.example.internal:3100/mcp
```

若启用令牌，客户端设置同名环境变量后，在命令末尾加 `--bearer-token-env-var BRUNO_MCP_TOKEN`。支持 mcpServers 的客户端可使用 [JSON 示例](./mcp.remote.example.json)。重连后调用 bruno_list 验证。新建和修改后在 Web 集合栏刷新即可查看。

## 本机接入（stdio）

本地客户端也可继续使用 stdio 入口，直接调用本机 Web API，不需要 HTTP MCP 令牌。这是本机进程权限，不受远程访问设置限制。

1. 在 bruno-server 目录安装依赖并运行 `npm start`。如果已经有最新的 Web 服务在运行，可跳过。
2. 将 [JSON 示例](./mcp.example.json) 的 bruno 项合入支持 mcpServers 的客户端，或把 [TOML 示例](./mcp.example.toml) 合入使用 mcp_servers 的配置。示例使用本机路径，换机器时修改 args。若客户端找不到 node，请将 command 改为 node.exe 的绝对路径。无需把 .env.local 或数据库密码交给客户端。开启 Web 密码后，独立 stdio 需要同名 BRUNO_WEB_PASSWORD 环境变量，推荐改用带 Bearer 令牌的 HTTP MCP。
3. 重新连接客户端，查看工具列表。示例开启读写，不开启实际发送。去掉 BRUNO_MCP_WRITE 即为只读。客户端应直接调用 node，避免 npm 输出干扰 stdio。
4. 可对 Agent 说“列出 Bruno 集合，在我指定的集合下创建一个 GET 请求，地址用 {{baseUrl}}/health，只保存，不发送”。在 Web 端先保存已有草稿，再点击集合侧栏刷新查看。

## 工作区

用 `bruno_list_workspaces` 查询工作区。可写时支持 `bruno_create_workspace`，例如 `{"name":"首页业务"}`。将返回的 id 作为后续数据调用的顶层 workspaceId。一次批量操作只能针对一个工作区，预览和提交必须指定相同的 ID。例如用 `bruno_list` 查询 `{"workspaceId":2,"parent_id":null}`。

工作区选择独立于 Web 标签页。省略 workspaceId 仍访问默认工作区 1，指定无效 ID 会失败。共享令牌允许选择任意工作区，执行请求仍需通过版本、环境和出站检查。

## 工具

|工具|用途|
|---|---|
|bruno_list_workspaces|查询工作区 ID、名称、版本|
|bruno_create_workspace|创建空工作区，需要写权限|
|bruno_list|按名称、类型或父节点分页查询。parent_id 为 null 时查根集合|
|bruno_get|查看字段名、变量名、认证类型、请求方法和版本号|
|bruno_history|查询最近 100 条记录内的状态与耗时|
|bruno_create|创建集合、文件夹、集合环境或 HTTP 请求|
|bruno_update|凭 id 和 version 修改名称、请求配置，移动请求，按名称合并变量|
|bruno_batch_create|一次创建最多 100 个节点，同名同类复用|
|bruno_sync|预览或提交增量同步，版本冲突整批回滚|
|bruno_batch_run|按顺序执行最多 20 个已授权测试并汇总断言|
|bruno_run|仅在配置发送许可后出现，执行已保存版本并返回状态、耗时、字节数|

写入示例，假设目标集合 ID 是 12。变量值在 Bruno 内设置，避免把真实凭据给 Agent。

```json
{
  "kind": "request",
  "name": "Health",
  "parent_id": 12,
  "config": {
    "method": "GET",
    "url": "{{baseUrl}}/health",
    "auth": "bearer",
    "token": "{{token}}"
  }
}
```

更新时例如 `{"id":42,"version":1,"config":{"method":"HEAD"}}`。只传需要修改的字段。params、headers、form 数组分别整体替换，行结构是 name、value、enabled。遇到版本冲突需重新读取。创建失败或超时后先查重。仅示例与 JS 模块提供专用删除操作。

## 批量创建和同步

启用 BRUNO_MCP_WRITE=1 后，调用 `bruno_batch_create` 或 `bruno_sync`。以下为两者通用的参数示例。

```json
{
  "dryRun": true,
  "items": [
    {"ref":"root","kind":"collection","name":"商品测试"},
    {"ref":"env","kind":"environment","name":"Test","parentRef":"root","vars":[{"name":"baseUrl","value":"https://api.example.org","enabled":true}]},
    {"ref":"folder","kind":"folder","name":"查询","parentRef":"root"},
    {"ref":"health","kind":"request","name":"健康检查","parentRef":"folder","config":{"method":"GET","url":"{{baseUrl}}/health","auth":"none"}}
  ]
}
```

- 每批 1–100 项，总大小不超过 1 MB。ref 为批内唯一的字母、数字、下划线或短横线。按父级在前、子级在后排序，parentRef 指向前一项，或用 parent_id 指向已存在的节点。
- `dryRun:true` 不写库，逐项返回 ref、action、id 和当前 version。新节点预览时没有真实 ID。确认预览后改用 `dryRun:false`。
- `bruno_batch_create` 对同一父级、同一类型、同名的唯一条目返回 reuse，不更新内容。同名请求指定的方法不一致会报错。名称有歧义时先核对目录。
- `bruno_sync` 预览返回 create、update 或 reuse。提交时给每个 update 项补上对应 id 和 version，防止覆盖并发编辑。重命名时从一开始就传 id 和 version。未提供的字段保留，params、headers、form 传入后整体替换，vars 按名称合并。不存在于清单中的记录保留。每批一个事务，失败整批回滚，超时先查再重试。

## 调试模式

在可信测试节点的 .env 中设置 `BRUNO_MCP_DEBUG=1`，执行 `docker compose up -d --build --force-recreate --wait` 后让 Agent 重新连接。stdio 模式在客户端启动 MCP 进程的 env 中设置该变量。默认值为 0。

- 开启后提供全部 26 个工具，允许跨工作区读写、读取脚本和 JS 源码、执行用例和重跑失败项。无需另设 WRITE、READ_CODE、EXECUTE、SCOPES 或 RUN。原来的集合和版本授权清单在此模式下不限制执行。
- 所有接入此节点的客户端共享这些权限。脚本源码可能包含凭据，已保存的请求也可能使用真实身份。请只在可信测试环境启用。HTTP 令牌与来源检查、内网目标 ALLOWED_ORIGINS、敏感值脱敏、数据版本检查和脚本沙箱保持生效。
- 带脚本的请求和 Example 使用 bruno_run_request 或 bruno_run_examples。旧版 bruno_run 和 bruno_batch_run 仍只执行无脚本的基础请求。执行工具不返回原始响应。工作区导出工具可以读取请求正文。
- 设置 `BRUNO_MCP_DEBUG=0` 并重新创建容器即可恢复常规配置。如需恢复只读摘要，请同时关闭 WRITE、EXECUTE、READ_CODE、SNAPSHOT，清空 SCOPES 和 RUN。

## 工作区导出与新建导入

需要用 Bruno CLI 时，导出参数加 `"format":"opencollection"`。使用 [本地测试与新建回导指南](docs/AGENT_GUIDE.md#用-bruno-cli-在本地测试) 中的 `bruno-files.mjs` 下载文件和预览导入。与下面的 JSON 模式共用工具和权限。

适用于 AI 把原工作区导出为 JSON，按需求修改副本，再导入为独立的新工作区。导入只接受未占用的新名称，不更新、覆盖或合并已有工作区。设置 BRUNO_MCP_SNAPSHOT=1 开启导出，导入还需 BRUNO_MCP_WRITE=1。BRUNO_MCP_DEBUG=1 同时开启两者。仅向可信 Agent 开放，快照不要自动提交到公开仓库。

1. 用 bruno_list_workspaces 确认源工作区。调用 bruno_export_workspace，传 `{"workspaceId":5}`。保存返回的 JSON。若使用 limit 和 offset 分页，按 nextOffset 翻页至 null，按顺序合并所有 items，最终 offset 设为 0，nextOffset 设为 null。分页期间避免其他人改动源工作区。
2. 在副本上编辑，保留完整的 globals、items、节点 id 和 parent_id。删去的项不会出现在新工作区。新增节点可省略 id，用 ref 和 parentRef 建立层级。Example 使用 UUID。节点按数组顺序排列，同一父级内顺序有效。
3. 调用 bruno_import_workspace，传 newWorkspaceName 和完整 snapshot 对象，默认 dryRun=true。核对 counts 和 redacted 后，用相同输入加 dryRun=false 提交。成功返回新 workspaceId，用该 ID 回读。失败则事务回滚。重名或提交结果不明时先重新查询，不自动改名重试。

下面是预览示例。实际使用时将 snapshot 替换为修改后的完整对象。

```json
{
  "newWorkspaceName": "接口测试 - 第二版",
  "dryRun": true,
  "snapshot": {
    "format": "bruno-workspace-v1",
    "workspaceId": 5,
    "globals": {"version": 1, "vars": []},
    "items": [
      {"ref":"root","kind":"collection","name":"示例集合","data":{}},
      {"parentRef":"root","kind":"request","name":"服务状态","data":{"method":"GET","url":"https://example.org/healthz"}}
    ]
  }
}
```

- snapshot.workspaceId 仅记录来源。新工作区、节点均分配新 ID，版本从 1 开始。无需访问原工作区即可导入。导入不会执行脚本或发送请求。
- 加密变量、认证口令和常见敏感字段的字面值在导出时替换为 `<bruno:redacted>`。导入后对应值清空，受保护的变量和键值行停用，需在 Web 中重新配置。变量引用保留。URL、正文、脚本、自定义字段仍可能包含明文，请先核对。
- 不包含历史、测试报告、Cookie 存储、文件附件、运行时变量或未保存草稿。单次导入请求上限 12 MB，请勿分批创建同一工作区。

## 自动化测试

远程 HTTP 模式在节点 .env 中配置并重建容器。stdio 模式给 MCP 进程设置相同变量并先运行 npm run build。服务启动会创建 bruno_test_runs 表。示例 ID 只用于演示，请先用 bruno_list_workspaces 和 bruno_list 查实际 ID。

```dotenv
BRUNO_MCP_WRITE=1
BRUNO_MCP_EXECUTE=1
BRUNO_MCP_READ_CODE=0
```

运行 `docker compose up -d --build --force-recreate --wait`，重新连接 Agent。上面的配置会提供 22 个工具。

- BRUNO_MCP_EXECUTE=1 允许所有能访问 MCP 的客户端执行所有工作区中现有和新建的集合、请求、脚本及示例，可使用集合所属的任何环境。此时 SCOPES 不会缩小执行范围。
- 只想授权指定集合和环境时，保持 BRUNO_MCP_EXECUTE=0，使用 BRUNO_MCP_SCOPES=1:12:7。多种授权同时配置时取并集。BRUNO_MCP_EXECUTE=0 仅关闭全局执行，完全停用执行还需清空 BRUNO_MCP_SCOPES 和 BRUNO_MCP_RUN。
- SCOPES 按 **工作区 ID:集合 ID:环境 ID** 授权，英文逗号分隔。0 环境表示不选环境。没有通配符。只给可信测试集合授权，许可涵盖该集合未来新增的请求、脚本和示例。默认不开启执行。
- MCP 与 Web 使用相同的出站规则。执行时采用变量和脚本处理后的 URL，允许访问多个公网服务。内网和本机目标须将来源加入 ALLOWED_ORIGINS，多个来源用英文逗号分隔。升级后不再限制单一公网目标，请仅向可信客户端授予执行权限，必要时通过网络出口限制可访问的服务。
- EXECUTE 和 SCOPES 仅限制执行，WRITE 仍是跨工作区的写权限，包括修改脚本和删除示例或 JS 文件。READ_CODE=1 会向有读取权限的客户端提供各工作区脚本和 JS 源码，请勿在源码中填写凭据。默认 bruno_get、bruno_list_examples 只给出代码是否存在及字段摘要。未配置令牌的远程 MCP 不能区分客户端，部署时请限制访问来源并配置 BRUNO_MCP_TOKEN。
- 旧版 BRUNO_MCP_RUN 和 bruno_run、bruno_batch_run 保留。精确授权项只允许无脚本的基础请求，不授权示例、公共模块或父级脚本。新版工具执行前校验全批权限，发送时校验请求、父级、变量和模块版本。新旧客户端和服务应一起升级。

|工具|参数和行为|
|---|---|
|bruno_list_examples|requestId，返回请求版本、示例 ID 和摘要|
|bruno_create_example|requestId、version、example，默认复制保存的请求头和正文，可覆盖 name、description、headers、mode、body、form、tests|
|bruno_update_example / bruno_delete_example|另传 exampleId，更新时 example 只传要改的字段。每次修改都返回新请求版本|
|bruno_manage_scripts|id、version，选传 preRequest、postResponse、tests，空字符串清除。支持集合、文件夹、请求|
|bruno_manage_js_file|action 为 create 时传 parent_id、name、source。update 和 delete 要传 id、version。更新可修改 source、name、parent_id|
|bruno_run_request|requestId、version、environmentId，可传 exampleId|
|bruno_run_examples|同上，不传 exampleId，按保存顺序运行所有示例|
|bruno_run_folder / bruno_run_collection|folderId 或 collectionId、对应节点 version、environmentId。递归跳过忽略项。有示例按示例执行，无示例执行原请求。allExamples=false 只运行基础请求|
|bruno_list_test_runs / bruno_get_test_report|最近 100 份摘要，或传 runId 读取单份报告|
|bruno_rerun_failed|runId，重跑失败且版本未变的请求，不包含跳过项。使用原环境和全新运行时，依赖登录等前置结果时应重新运行完整流程|

所有调用均传 workspaceId。先给请求新增示例，例如调用 bruno_create_example。

```json
{"workspaceId":1,"requestId":42,"version":3,"example":{"name":"缺少 UID","mode":"json","body":"{}","tests":"test('业务错误码', () => expect(res.getBody().code).to.equal(30560019))"}}
```

使用返回的新版本调用 bruno_run_examples，或用 bruno_run_collection 执行集合。

```json
{"workspaceId":1,"collectionId":12,"version":1,"environmentId":7,"stopOnFailure":false}
```

请求按树顺序串行执行，每次运行独立维护变量和 Cookie。同步 QuickJS 脚本支持继承和集合内 require。Example Tests 最后执行。存在断言时按断言判断，否则检查 HTTP 2xx。脚本异常会判失败。默认失败停止。调用为同步执行，大集合请延长客户端超时或分文件夹运行。超时后先查报告与历史，切勿盲目重发。

报告在执行结束时写入 MySQL。包含状态码、耗时、成功数、失败数和跳过数。failedAssertions 是本条用例中的断言序号，failures 给出节点 ID、阶段、是否为 Example 和脚本内断言序号，均从 1 开始。为防止敏感值泄漏，不返回脚本日志、动态断言文本或原始响应。报告写入失败会返回 warning，已发送请求不会回滚。

## 可选发送

HTTP 模式在服务端、stdio 模式在客户端的 env 中配置以下执行清单，重连后生效。

```text
BRUNO_MCP_RUN=42:3:7,51:1:0
```

每项按请求 ID、请求版本、环境 ID 排列，环境 0 表示不使用集合环境。示例可调用 `bruno_run` 并传入 `{"requestId":42,"version":3,"environmentId":7}`。目标来源是解析变量后的协议、主机和非默认端口，不带路径或尾斜杠。私网目标还需要 Web 服务本身的 ALLOWED_ORIGINS 许可。不自动跟随跳转。修改请求会增加版本，需要重新授权。环境和上级变量的值不随请求版本冻结，可能改变路径、参数或身份，执行前应核对。建议执行客户端关闭写入，并由客户端确认每次发送。

### 批量测试

`bruno_batch_run` 与 `bruno_run` 共用 BRUNO_MCP_RUN 的许可。常规模式下配置执行清单后才注册。每批 1–20 项，发送前统一核对授权组合、请求版本和环境归属，发送时逐项检查实际来源和最新请求版本。

```json
{
  "stopOnFailure": true,
  "cases": [
    {"requestId":42,"version":3,"environmentId":7,"expectedStatus":200,"expectedCode":0,"maxMs":2000},
    {"requestId":51,"version":1,"environmentId":0,"expectedStatus":204}
  ]
}
```

HTTP 默认期望 2xx。expectedCode 严格比较响应 JSON 顶层 code，字符串和数字区分类型。maxMs 是耗时断言，不改变请求超时。返回 total、passed、failed、skipped 和逐项 results，不返回响应正文。默认首个失败后停止，显式传 false 可继续。已发送的外部请求不能回滚，遇到超时先检查历史与实际业务状态。

## 数据边界

- 工具结果不返回 URL 原文、请求正文、字段值、凭据字段或响应内容。集合名、请求名、参数名、变量名等会发送给 Agent，请不要在名称中保存秘密。
- MCP 进程会在本机读取完整集合以便合并修改。权限开关只作用于此适配器。Web API 仍是无登录的本机服务，其他有本机网络访问权限的程序可直接访问。请只连接可信客户端。
- 写入限定在单次指定的工作区，允许修改既有请求和环境。其他人或 Agent 修改后发送前应重新检查请求地址和变量。未配置全局变量写入和删除工具。
- 运行 `npm test` 可执行真实 stdio 客户端测试，使用临时集合和本机回显服务。
