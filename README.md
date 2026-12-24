# Bruno Web

**给 AI Agent**　从 [Bruno Web Agent 使用手册](docs/AGENT_GUIDE.md) 开始。支持 [MCP 导出原生 YAML、Bruno CLI 本地测试和新建回导](docs/AGENT_GUIDE.md#用-bruno-cli-在本地测试)。包含工作区 JSON、变量优先级、脚本 API、用例执行与报告解读，配有 [可导入示例](docs/examples/workspace.json) 和 [本机模拟服务](docs/examples/mock.mjs)。

独立运行的 Node.js 24 + TypeScript + React 应用。使用 Express 和 mysql2。构建、运行和测试均不需要原版 Bruno 仓库或 Electron。来自 Bruno 的主题、请求方法组件及图标已随项目放在 [web/vendor/bruno](./web/vendor/bruno)，保留了 [MIT 许可](./web/vendor/bruno/license.md)。

## 工作区

在左上角点击工作区名称，切换、新建或管理当前工作区。首次升级会为原来的集合和请求补上默认工作区 ID 1，保留原 ID、版本、加密数据、排序和历史。默认工作区可改名，不能删除。删除其他工作区需输入名称，确认后永久删除该区数据。

每个工作区独立保存集合树、环境、全局变量、排序和历史。Cookie 还按浏览器会话区分。不同标签页可同时使用不同工作区。当前使用共享访问凭据，所有获准登录的人都能选择任何工作区，尚未实施成员权限。

升级前备份数据库和加密密钥，停掉连接同一库的旧版实例，首次启动需要建表和 ALTER 权限。升级后请勿混用不识别工作区的旧版服务。

使用 GET /api/workspaces 列出工作区，POST 同一路径创建（name），PUT /api/workspaces/:id 重命名，DELETE 同一路径删除（都传 name 和 version）。其余数据 API 统一用请求头 `X-Workspace-Id` 指定目标，缺省为 1。MCP 用法见 [MCP.md](./MCP.md)。

## 无状态部署

所有应用实例使用同一个 MySQL 库、同一份 BRUNO_SECRET_KEY 和一致的 Web、MCP、目标来源配置。负载均衡无需会话粘滞。应用容器可用只读文件系统，无需共享磁盘。重启不恢复进行中的请求，写操作超时后先核对结果。

- 从旧版升级时，先把原 .bruno-key 或 BRUNO_KEY_FILE 指向的文件内容放入 BRUNO_SECRET_KEY。旧版 Docker 默认密钥在 /app/data/.bruno-key，更新容器前请从旧实例安全取出并备份。不要生成替代密钥。旧版进程内存里的 Cookie 无法迁移，需要重新登录一次。
- 全新部署时，一次性运行 `openssl rand -base64 32` 生成密钥，保存到密钥管理系统或本地忽略的环境文件，并让所有副本复用。服务启动时校验密钥格式，不再自动生成或读取密钥文件。
- Cookie 按工作区和浏览器会话加密存入 MySQL。单个 Cookie 遵循自身有效期，整个会话闲置 24 小时失效，服务每分钟分批清理。每个会话最多 500 条、序列化后最多 1 MB。工作区删除后关联会话一并删除。

## Docker 部署

安装 Docker Compose v2。复制 `deploy.env.example` 为 `.env`，填写现有 MySQL 的 DB_DSN、浏览器实际访问的 BRUNO_WEB_ORIGIN（如 `https://bruno.example.org` 或 `http://192.168.1.100:3100`，无末尾斜杠）、BRUNO_WEB_PASSWORD、独立的 BRUNO_MCP_TOKEN 和 BRUNO_SECRET_KEY。若数据库在宿主机，容器内地址用 host.docker.internal。不要将真实配置提交到 Git。

```sh
docker compose up -d --build --wait
```

新环境也可同时启动 MySQL 8.4。设置 MYSQL_PASSWORD，并将 DB_DSN 填为 `dsn://bruno:相同密码@tcp(mysql:3306)/bruno`，执行 `docker compose -f compose.yaml -f compose.mysql.yaml up -d --build --wait`。MySQL 不向宿主机发布端口。密码在首次创建数据卷时生效。MySQL 数据保存在独立卷中，不要在有业务数据的节点上执行 down -v。

浏览器用用户名 `bruno` 和 BRUNO_WEB_PASSWORD 进行 HTTP Basic 认证。MCP 客户端连接同一来源的 `/mcp`，使用独立的 Bearer 令牌，默认只读。健康检查 `GET /healthz` 只返回数据库可用状态。容器用 BRUNO_PORT 配置宿主机端口，默认 3100。反向代理部署时设置 BRUNO_BIND_IP=127.0.0.1，保留原始 Host（含非默认端口）和 Authorization。跨网络使用 HTTPS，避免通过明文 HTTP 传递凭据。页面访问者可切换所有工作区并共享请求执行权限，请只授予可信人员。

## 本机启动

在 `D:\code\bruno_web\bruno-server` 中运行。首次安装执行 `npm ci`。设置 `DB_DSN` 和 `BRUNO_SECRET_KEY`。以下为 PowerShell 示例，请替换示例账号和地址。

```powershell
$env:DB_DSN = 'dsn://bruno:replace-me@tcp(127.0.0.1:3306)/bruno'
$env:BRUNO_SECRET_KEY = '替换为已备份的 Base64 密钥'
npm run db:check
npm start
```

密码按原文解析，可包含 `@`、`:` 等字符，不要进行 URL 编码。省略库名时连接 `bruno`，省略端口时使用 `3306`。目标库需已存在。原来的 DB_HOST、DB_PORT、DB_USER、DB_PASSWORD 和 DB_NAME 需合并为上述连接串。

部署时可直接注入环境变量，无需配置文件。本地开发也可以从 `.env.example` 复制到 `.env.local` 并填写连接串。进程环境变量优先于文件中的同名值。不要提交包含真实密码的文件。

访问 http://127.0.0.1:3100 。默认连接 bruno 库，启动时按 schema.sql 建立缺失的 bruno_nodes、bruno_globals、bruno_order 和 bruno_history 表。改动前端后执行 `npm run build` 并刷新页面。改动后台或环境配置后重启服务。

## 操作

1. 新建集合，将鼠标移到左侧的集合或文件夹上，使用加号添加请求。右键或点击省略号打开集合和文件夹菜单。删除集合或文件夹会级联删除子项和关联历史。
2. 右上角选择或新建环境。可在地址、参数、请求头、Bearer Token 和正文里使用 `{{baseUrl}}` 等变量。后面的范围覆盖前面的同名值，顺序为全局、集合、外层至内层文件夹、环境、请求。点击顶栏“全局变量”配置跨集合的公共值。支持最多 20 层嵌套引用，循环引用会报错。请求编辑器输入 `{{` 可用方向键和 Enter 或 Tab 补全，悬停在非密码输入框上可预览当前值。
3. Ctrl+S 将请求配置保存到共享 MySQL。Ctrl+Enter 发送当前内容，发送不会更新共享请求配置。历史侧栏展示最近 100 条响应的请求引用、方法、状态码和耗时，点击打开当前版本。历史不保存响应正文。
4. 停止编辑约 500 毫秒后，浏览器按工作区和请求 ID 将草稿写入 IndexedDB。看到“本地草稿 · 未同步到服务器”后，同一浏览器和站点可在刷新或切换工作区后恢复。附件需要重新选择。存储失败时请及时另存或导出。
5. 编辑请求的省略号菜单里可以修改保存位置，或点击“复制请求”将当前草稿保存为新的请求。跨集合移动后按目标集合的变量与环境解析。
6. Body 支持 JSON、文本、x-www-form-urlencoded 与 multipart 文本字段和文件。Auth 可选 No Auth、Bearer、Basic 或 API Key（Header / Query）。切换认证方式会保留其他方式的输入值。若需要清除凭据，请先清空对应字段并保存。

### 本地草稿与版本冲突

保存时校验请求版本。若其他人已更新请求，可对比双方修改、使用服务端版本、另存为，或选择“保留本地版本”后再按 Ctrl+S。最后一种操作会用整份本地配置覆盖服务端配置，保留服务端名称和位置。发送时检测到版本变化会先拦截，核对后可以确认发送草稿。原请求被删除时，可从“找回草稿”另存为新请求或导出 JSON，原请求已加密保存的变量值需重新填写。

草稿和编辑前快照在本地加密，密钥也保存在同一浏览器中。同源脚本和共用浏览器配置的用户仍可读取内容。导出的 JSON 是明文，可能含凭据。更换站点地址、浏览器或设备不会同步草稿，清除站点数据会删除草稿。

## 集合和文件夹菜单

右键点击左侧目录，或悬停后点击省略号。可用方向键选择命令，Esc 关闭。目录或菜单获得焦点后可用 Ctrl+N 新建请求、Ctrl+D 克隆、Ctrl+C 复制、Ctrl+V 粘贴、Ctrl+R 重命名，部分浏览器会保留自己的快捷键。

- **克隆** 在同级创建副本。**复制** 后，文件夹可粘贴进其他集合或文件夹，集合可粘贴到工作区顶层。仅限当前工作区。按提交时的已保存内容复制整棵目录，包括环境、脚本和加密变量，不复制历史和本地草稿。
- **忽略** 会保存到共享目录配置，Web 批量运行会跳过该目录及其后代。可取消忽略。单独发送请求不受影响。
- **信息** 显示路径、ID、版本、请求数和忽略情况。**设置** 可管理变量、脚本和测试。
- **运行** 打开预览，选择环境并核对请求，再点击「开始运行」确认。会按目录顺序发送真实请求，使用已保存版本和当前 Cookie，运行时变量在本次运行内共享，结束后丢弃。本地草稿和附件不参与。脚本异常或断言失败视为失败，没有断言时要求 HTTP 2xx。默认失败停止，可取消勾选。已发送的操作无法回滚，停止后仍应检查实际业务状态。
- 当前批量运行由 Web 页面执行，结果仅在弹窗中展示。桌面版的 New App、文件管理器与终端入口尚未提供。

## 请求示例（Examples）

示例可填写独立的 Tests。Web 单次发送时先选择已保存的示例，保持 Headers 和 Body 与示例一致。请求断言执行后再执行示例断言。Web 目录运行器执行基础请求，逐条执行所有示例请用 MCP 的 bruno_run_examples 或 bruno_run_collection。

右键请求选择「新建 Example」，或在发送按钮旁选择「当前内容另存为示例」。可为同一请求保存多组示例，点击左侧请求下的 E 子项即可查看、修改、重命名或删除。示例包含名称、描述、Headers 及 Body，支持 JSON、文本、表单和 multipart 文本字段。文件附件、响应内容和认证设置不在示例内。

- 选择 Examples 下拉框中的名称会替换当前请求的 Headers 和 Body，保留 URL、Params、Auth、变量和脚本。检查后点击发送。切换请求前可从下拉框恢复首次填充前的内容。
- 保存示例会单独更新 MySQL 和请求版本，其他未保存修改继续留在本地草稿。发送不保存请求配置，Ctrl+S 可将填充后的内容设为共享请求配置。
- 示例内容在工作区内明文共享，敏感字段请用变量占位符。导入 Bruno JSON 或 .bru 时读取其中示例的请求头和正文，不会自动更新之前导入的集合。

## 新建 JS 文件

右键集合或文件夹，选择「新建 JS 文件」。例如在集合下创建 utils 文件夹，再创建 common.js，写入以下内容并按 Ctrl+S。

```js
module.exports = {
  checkSuccess(body) {
    return body?.code === 0;
  }
};
```

在同一集合的 Tests 中引用，也可以在 Pre Request 或 Post Response 使用。

```js
const { checkSuccess } = require('/utils/common');
test('业务成功', () => expect(checkSuccess(res.getBody())).to.equal(true));
```

- 输入 `require('/` 可补全集合内的路径。以 / 开头从集合根目录查找，./ 和 ../ 从当前脚本所属目录查找。引用可以省略 .js，区分大小写。重命名和移动文件后需自行更新引用。
- 支持 module.exports、exports、嵌套依赖和循环依赖。单段脚本内重复加载复用模块，循环引用只能看到当时已导出的值。不同节点和阶段之间请用 bru.setVar 传值。不能加载其他集合、主机文件、Node 内置模块或 npm 包。
- 单文件上限 128K 字符。草稿留在浏览器，执行只使用已保存的文件。代码以明文保存在共享数据库，请用变量传递凭据。文件不单独执行，也不计入批量运行的请求数。
- 首次启动自动在 bruno_nodes.kind 枚举末尾添加 js，旧库需要 ALTER 权限。部署时请同步升级各实例。

## 集合、文件夹和请求脚本

在左侧集合或文件夹上悬停，点击「编辑脚本」，也可以在节点设置中切换 Variables、Script 和 Tests。编辑完成后点击弹窗底部「保存」。父级脚本自动应用到所有后代请求，无需逐条复制。在子文件夹或请求的 Script 或 Tests 中点击「继承的脚本」可核对来源、版本和执行顺序。

| 阶段 | 顺序 |
| --- | --- |
| Pre Request | 集合 → 外层文件夹 → 内层文件夹 → 请求 |
| Post Response | 请求 → 内层文件夹 → 外层文件夹 → 集合 |
| Tests | 集合 → 外层文件夹 → 内层文件夹 → 请求 |

各层共享本次请求配置与运行时变量。后执行的前置脚本可以覆盖先前设置的同名请求头和变量。任一前置脚本抛错时不发送。后置脚本或测试出错时保留响应并继续其余层级，测试结果、日志及异常都会标注来源。父级版本过期时，Web 会拦截发送并更新集合树，核对后再发送。

在 Web 请求编辑器打开 **Script → Pre Request / Post Response** 或 **Tests**。支持 JavaScript 高亮、折叠、API 补全、Ctrl+Space 和插入示例。首次发送或脚本修改后需要确认信任。脚本随 Ctrl+S 保存到请求配置，共享工作区可读，请勿将凭据硬编码进脚本。

例如在登录请求的 Post Response 提取 Token，按实际响应结构调整字段。

```js
const token = res.getBody()?.data?.token;
if (!token) throw Error("缺少登录凭据");
bru.setVar("token", token);
```

在同一集合、同一环境下，下一个请求的 Auth 选 Bearer 并填入 `{{token}}`。Pre Request 可以动态设置请求头和正文。

```js
bru.setVar("timestamp", Date.now());
req.setHeader("X-Time", String(bru.getVar("timestamp")));
```

在 Tests 中使用 Chai 断言。发送后在右侧「测试结果」查看本次通过、失败及 console 日志。前置脚本抛出异常会停止发送，后置脚本异常仍保留 HTTP 响应。单条 test 的断言失败会记录为失败并继续下一条。

```js
test("HTTP 200", () => expect(res.getStatus()).to.equal(200));
test("业务成功", () => expect(res.getBody().code).to.equal(0));
test("耗时小于两秒", () => expect(res.getResponseTime()).to.be.below(2000));
```

- `bru.getVar/setVar/deleteVar/getAllVars/interpolate` 操作或读取变量。可读普通环境变量、全局变量和请求变量（getEnvVar/getGlobalEnvVar/getRequestVar），不提供已加密变量明文。setEnvVar 和 deleteEnvVar 仅操作运行时覆盖值。运行时优先级最高，删除后恢复下层值。
- `req` 提供 getUrl/setUrl、getMethod/setMethod、getHeader/getHeaders/setHeader/deleteHeader、getBody/setBody。修改只影响本次发送。读取的是编辑器配置，不含代理自动添加的 Cookie 和认证头。正文接口面向文本和 JSON。
- `res` 在 Post Response 和 Tests 可用，提供 getBody、getHeader/getHeaders、getStatus、getStatusText、getResponseTime。各阶段使用独立 QuickJS 实例，通过 bru.setVar 传递 JSON 可序列化数据。
- **Vars** 可查看变量名和清空运行时变量。变量按标签页、工作区、集合和环境隔离，随请求交给代理解析，不写共享环境。刷新页面或切换工作区会清空。运行时最多 200 项，序列化总长最多 128K 字符。测试和日志仅保留在当前页面，日志或失败信息中可能包含敏感数据。
- 仅执行可信脚本。脚本能修改目标地址、请求内容并读取响应和运行时变量。浏览器 Worker 内的 QuickJS 不提供 Node、DOM 或网络 API。每阶段脚本最长 65536 字符，QuickJS 堆限制 48 MiB，执行预算约 1 秒，Worker 总超时 5 秒。仅支持同步脚本和集合内的 CommonJS 模块，不支持异步请求。MCP 的新版运行工具支持继承脚本、Example Tests 和公共模块，需要[全局或集合执行授权](MCP.md#自动化测试)。

## 编辑与导入

- JSON 请求体和 100000 字符以内的 JSON 对象、数组响应使用 CodeMirror。点击行号旁的三角形折叠，或使用“全部折叠”和“全部展开”。较大响应按原文展示。
- Body 选择 Multipart Form，选择文件后可以修改字段名。单次最多 20 个文件、合计 10 MB。文件只在浏览器的请求标签页内临时保留，关闭标签或刷新后需重新选择。不会将文件保存到集合或通过 MCP 执行。
- 拖动同一层级的集合、文件夹和请求可以排序，搜索时禁用拖拽。跨层级移动请求请用“编辑 → 保存位置”。
- Cookies 面板可查看名称与作用域、添加、更新、移除及清空 Cookie。按工作区与浏览器会话隔离，重启后保留。显式 Cookie 请求头优先，MCP 不使用页面会话。
- 地址栏保存按钮左侧的 `</>` 打开 Generate Code，读取当前草稿，使用与 Bruno 相同版本的 HTTPSnippet 客户端清单，支持 20 个语言或协议选项和 39 种客户端组合，包括 Go、Java、Node.js、C#、Python、Shell、Rust、PHP 和 HTTP/1.1。取消 Interpolate Variables 保留模板，包括 Cookie 中的 sid={{id}}。当前请求没有变量时此选项停用。Cookie 等凭据默认隐藏，勾选“显示明文凭据”后，预览和复制均包含草稿中的明文凭据，关闭弹窗后重置。加密变量、运行时变量和自动附加的会话 Cookie 不会导出明文。生成过程不会发送请求。Shell 命令采用 POSIX 引号，附件需手动补充。GET / HEAD 的请求体在 curl 中保留，Web 发送和 fetch 会忽略。
- 顶部“导入 cURL”接受常用 POSIX 格式的单条命令，支持 -X、-H、-d、-u、-F 文本字段等。不会调用 shell 或读取本地文件。需要复制命令时，点击地址栏 `</>`，默认打开 Shell → curl。
- “导入集合”支持 Postman v2 JSON、Bruno 导出 JSON 和包含 .bru 文件的目录。使用 npm 包 @usebruno/lang 解析，无需原版工程。每次作为新集合导入，支持常见 HTTP 请求、子目录、变量和 Bruno 环境文件。脚本、测试、附件和高级认证不会完整迁移，请核对后再发送。最多 1000 个文件、10 MB、2000 条记录。

## 敏感变量

在变量行勾选“敏感”并保存。已存在的普通变量不会自动迁移。全局、集合、文件夹、环境和请求变量均可使用。服务用 AES-256-GCM 加密标记的值，读取配置时只返回占位状态。需要更新时直接输入新值。复制请求时需重新填写请求级加密变量。直接填在 Auth、Header、URL 或正文中的内容仍按原值保存，建议改为引用敏感变量。

**请单独安全备份 BRUNO_SECRET_KEY**，迁移或重新部署时需恢复相同密钥。已有加密数据时请勿直接更换或删除密钥，否则无法解密。此功能保护数据库中的静态数据，能调用服务的客户端仍可通过发送请求使用变量，目标服务也可能在响应中回显它们。

## 使用范围

- 直接启动默认仅允许本机访问 Web。远程部署设置 BRUNO_WEB_ORIGIN、BRUNO_WEB_PASSWORD 和 BRUNO_MCP_HOST=0.0.0.0。Web 密码也保护本机入口，不支持分用户隔离。/mcp 可单独开放给远程客户端。未标记为敏感的配置可被连接此服务的浏览器读取。仅用于受信任的本地环境，请勿写入生产密钥或直接开放公网。
- 请求从 Node.js 主机发出。内网、本机等非公网目标默认禁止。按需在 .env.local 设置 ALLOWED_ORIGINS，例如 `ALLOWED_ORIGINS=http://127.0.0.1:8080,https://dev.example.test`，使用精确的协议、主机、非默认端口，不带末尾斜杠或路径。
- 支持 HTTP(S) 文本和 JSON，域名优先使用 IPv4（当前只查询 A 记录）。不自动跟随重定向。请求配置上限 1 MB，响应上限 5 MB，超时 30 秒。暂不支持二进制响应下载、gRPC 和 WebSocket。

## 验证

`npm run check` 执行类型检查。`npm test` 构建页面并启动临时服务（端口 3197 和 3198）和本地回显端点，用无头浏览器测试新建、保存、刷新、发送、历史和冲突。测试会在配置的库内创建随机命名的临时集合并在 finally 清理。可通过 BROWSER_PATH 指定 Edge 或 Chromium 路径。

## MCP

Agent 可以通过 [工作区快照](./MCP.md#工作区导出与新建导入) 导出 JSON、修改副本并预览，最后导入成新工作区，保留原工作区。

需要临时使用所有 26 个工具时，可在可信测试节点开启 [MCP 调试模式](./MCP.md#调试模式)。

外部 Agent 可通过 [Streamable HTTP 或本机 stdio](./MCP.md) 查询、创建、更新和按许可执行已保存的请求。节点设置 BRUNO_MCP_HOST=0.0.0.0 后，客户端连接 http://节点地址:3100/mcp。默认只读。
