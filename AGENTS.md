# Bruno Web Agent 入口

使用本项目管理接口或运行集成测试时，先读 [Agent 使用手册](docs/AGENT_GUIDE.md)。部署和连接配置见 [MCP.md](MCP.md)。可复用的 Agent Skill 位于 [skills/bruno-test-collection/SKILL.md](skills/bruno-test-collection/SKILL.md)。

- 导出、修改、导入工作区时，在副本上编辑。导入只创建新工作区，默认只预览。提交后用新 workspaceId 重新发现所有节点 ID。
- 学习数据格式可看 [JSON 示例](docs/examples/workspace.json)。[本机模拟服务](docs/examples/mock.mjs) 提供配套测试接口。
- 脚本和测试按 [运行规则](docs/AGENT_GUIDE.md#组织并执行测试) 执行。只要求设计、创建或导入时，不自动发送业务请求。
