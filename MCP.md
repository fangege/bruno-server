# 外部 Agent 操作 Bruno Web

通过本机 stdio 连接。客户端启动 Node.js 24 进程，进程只向本机 Bruno Web API 发请求，不读取数据库配置。无需模型 Key 或额外监听端口。当前没有远程 MCP HTTP 入口。

## 接入

1. 在 bruno-server 目录安装依赖并运行 `npm start`。如果已经有最新的 Web 服务在运行，可跳过。
2. 将 [JSON 示例](./mcp.example.json) 的 bruno 项合入支持 mcpServers 的客户端，或把 [TOML 示例](./mcp.example.toml) 合入使用 mcp_servers 的配置。示例使用本机路径，换机器时修改 args。若客户端找不到 node，请将 command 改为 node.exe 的绝对路径。无需把 .env.local 或数据库密码交给客户端。
3. 重新连接客户端，查看工具列表。示例开启读写，不开启实际发送。去掉 BRUNO_MCP_WRITE 即为只读。客户端应直接调用 node，避免 npm 输出干扰 stdio。
4. 可对 Agent 说“列出 Bruno 集合，在我指定的集合下创建一个 GET 请求，地址用 {{baseUrl}}/health，只保存，不发送”。在 Web 端先保存已有草稿，再点击集合侧栏刷新查看。

## 工具

|工具|用途|
|---|---|
|bruno_list|按名称、类型或父节点分页查询。parent_id 为 null 时查根集合|
|bruno_get|查看字段名、变量名、认证类型、请求方法和版本号|
|bruno_history|查询最近 100 条记录内的状态与耗时|
|bruno_create|创建集合、文件夹、集合环境或 HTTP 请求|
|bruno_update|凭 id 和 version 修改名称、请求配置，移动请求，按名称合并变量|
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

更新时例如 `{"id":42,"version":1,"config":{"method":"HEAD"}}`。只传需要修改的字段。params、headers、form 数组分别整体替换，行结构是 name、value、enabled。遇到版本冲突需重新读取。创建失败或超时后先查重。没有删除工具。

## 可选发送

在客户端的 env 中同时配置以下两项，重连后生效。

```text
BRUNO_MCP_RUN=42:3:7,51:1:0
BRUNO_MCP_ORIGIN=https://api.example.com
```

每项按请求 ID、请求版本、环境 ID 排列，环境 0 表示不使用集合环境。示例可调用 `bruno_run` 并传入 `{"requestId":42,"version":3,"environmentId":7}`。目标来源是解析变量后的协议、主机和非默认端口，不带路径或尾斜杠。私网目标还需要 Web 服务本身的 ALLOWED_ORIGINS 许可。不自动跟随跳转。修改请求会增加版本，需要重新授权。环境和上级变量的值不随请求版本冻结，可能改变路径、参数或身份，执行前应核对。建议执行客户端关闭写入，并由客户端确认每次发送。

## 数据边界

- 工具结果不返回 URL 原文、请求正文、字段值、凭据字段或响应内容。集合名、请求名、参数名、变量名等会发送给 Agent，请不要在名称中保存秘密。
- MCP 进程会在本机读取完整集合以便合并修改。权限开关只作用于此适配器。Web API 仍是无登录的本机服务，其他有本机网络访问权限的程序可直接访问。请只连接可信客户端。
- 写入针对整个工作区，允许修改既有请求和环境。其他人或 Agent 修改后发送前应重新检查请求地址和变量。未配置全局变量写入和删除工具。
- 运行 `npm test` 可执行真实 stdio 客户端测试，使用临时集合和本机回显服务。