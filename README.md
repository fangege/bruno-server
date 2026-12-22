# Bruno Web

独立运行的 Node.js 24 + TypeScript + React 应用。使用 Express 和 mysql2。构建、运行和测试均不需要原版 Bruno 仓库或 Electron。来自 Bruno 的主题、请求方法组件及图标已随项目放在 [web/vendor/bruno](./web/vendor/bruno)，保留了 [MIT 许可](./web/vendor/bruno/license.md)。

## 启动

在 `D:\code\bruno_web\bruno-server` 中运行。首次安装执行 `npm ci`。如果还没有 `.env.local`，从 `.env.example` 复制并填写 MySQL 参数。保留已有本地配置，避免提交密码。

```powershell
npm run db:check
npm start
```

访问 http://127.0.0.1:3100 。默认连接 bruno 库，启动时按 schema.sql 建立缺失的 bruno_nodes、bruno_globals 和 bruno_history 表。改动前端后执行 `npm run build` 并刷新页面。改动后台或环境配置后重启服务。

## 操作

1. 新建集合，将鼠标移到左侧的集合或文件夹上，使用加号添加请求。省略号菜单可以重命名、修改变量或删除。删除集合或文件夹会级联删除子项和关联历史。
2. 右上角选择或新建环境。可在地址、参数、请求头、Bearer Token 和正文里使用 `{{baseUrl}}` 等变量。后面的范围覆盖前面的同名值，顺序为全局、集合、外层至内层文件夹、环境、请求。点击顶栏“全局变量”配置跨集合的公共值。支持最多 20 层嵌套引用，循环引用会报错。请求编辑器输入 `{{` 可用方向键和 Enter 或 Tab 补全，悬停在非密码输入框上可预览当前值。
3. Ctrl+S 保存，Ctrl+Enter 发送当前内容。发送不自动保存草稿。历史侧栏展示最近 100 条响应的请求引用、方法、状态码和耗时，点击打开当前版本。历史不保存响应正文。
4. 浏览器只在本地保存主题、上次请求 ID 和选中的环境 ID。请求和变量由 API 读写 MySQL。修改冲突时先复制草稿再刷新。

5. 编辑请求的省略号菜单里可以修改保存位置，或点击“复制请求”将当前草稿保存为新的请求。跨集合移动后按目标集合的变量与环境解析。
6. Body 支持 JSON、文本、x-www-form-urlencoded 与 multipart 文本字段。Auth 可选 No Auth、Bearer、Basic 或 API Key（Header / Query）。切换认证方式会保留其他方式的输入值。若需要清除凭据，请先清空对应字段并保存。

## 使用范围

- 服务仅绑定 127.0.0.1，无登录和访问隔离。配置和变量按原值保存在数据库中，连接此服务的浏览器可读取全部配置。仅用于受信任的本地环境，请勿写入生产密钥或直接开放公网。
- 请求从 Node.js 主机发出。内网、本机等非公网目标默认禁止。按需在 .env.local 设置 ALLOWED_ORIGINS，例如 `ALLOWED_ORIGINS=http://127.0.0.1:8080,https://dev.example.test`，使用精确的协议、主机、非默认端口，不带末尾斜杠或路径。
- 支持 HTTP(S) 文本和 JSON，域名优先使用 IPv4（当前只查询 A 记录）。不自动跟随重定向。请求配置上限 1 MB，响应上限 5 MB，超时 30 秒。暂不支持脚本、导入导出、二进制文件、gRPC 和 WebSocket。

## 验证

`npm run check` 执行类型检查。`npm test` 构建页面并启动临时服务（端口 3197）和本地回显端点，用无头浏览器测试新建、保存、刷新、发送、历史和冲突。测试会在配置的库内创建随机命名的临时集合并在 finally 清理。可通过 BROWSER_PATH 指定 Edge 或 Chromium 路径。

## MCP

外部 Agent 可通过 [本机 MCP 服务](./MCP.md) 查询、创建、更新和按许可执行已保存的请求。
