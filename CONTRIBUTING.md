# 参与贡献 Lura

感谢关注并参与 Lura 开发。本仓库是一个运行在用户本机的 AI 端到端交付运行时，开发约定和设计权威入口以 [AGENTS.md](AGENTS.md) 为准。

发现可利用的安全漏洞时，**不要**提交公开 Issue 或 PR，请按 [SECURITY.md](SECURITY.md) 的方式私下报告。参与社区交流和协作请遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

## 本地环境

- **Node.js ≥ 24**（直接运行可擦除 TypeScript，禁参数属性、枚举、namespace 等非可擦除语法；相对导入必须带 `.ts` 扩展名）
- **Git**（所有 git 调用经 `execFile`，禁用 shell）
- **pnpm 11.23.0**（与 CI 一致，仅在需要构建/测试 `packages/node-plugin` 或 `packages/delegate` 时使用）

```bash
npm ci
pnpm install --frozen-lockfile   # 安装插件工作区依赖（node-plugin / delegate）
npm run build                    # 构建 dist/、dist/web/、节点插件与运行时桥接
```

> 仓库根 `package.json` 运行时依赖为零（`yaml` 已在构建期打入 bundle）。新增任何依赖前请先在 Issue 中讨论理由；结构边界由 [test/invariants.test.ts](test/invariants.test.ts) 钉住。

## 开始修改前

1. **先读权威文档**：每次改动前先看 [docs/roadmap.md](docs/roadmap.md) 的当前阶段、授权与待决项，并按 [AGENTS.md](AGENTS.md) 的索引补读对应章节（设计、架构决策、实现指南、节点协议）。
2. **设计先行**：代码与文档冲突时停下报告，不要自行裁决哪一方为准。设计变更先更新 `docs/design.md` 与 `docs/decisions.md`，再写代码。
3. **缺陷先分流**：修 bug 与新增功能同等受规格约束。开修前按 [AGENTS.md](AGENTS.md)「缺陷分流与修复纪律」确认属于实现缺陷、契约缺口、设计缺口还是读面缺口，并将结论写进 commit body 一行。需要新增事件类型、状态字段、节点类型或运行时依赖的设计缺口，请先开 Issue 讨论。
4. **同步派生文档**：修改 [docs/usage.md](docs/usage.md) 的命令参考、故障排查或内置图章节后，运行 `npm run skill:refs` 重新生成插件 references；修改 `packages/delegate` 或对应源文档后，运行 `pnpm -C packages/delegate build` 并提交产物。

## 分支与提交

- 基于远程最新的 `main` 创建任务分支，命名体现意图（如 `feat/xxx`、`fix/xxx`、`docs/xxx`、`chore/xxx`）。
- 提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)。
- 不要在普通 PR 中修改版本号、打 tag 或改动发布流水线（除非维护者明确要求）；发布流程见 [RELEASING.md](RELEASING.md)。
- 保持每个 PR 聚焦一个主题，改动尽量精简。

## 本地检查

PR 门禁 [.github/workflows/ci.yml](.github/workflows/ci.yml) 会运行以下离线检查（零模型调用）：

```bash
npm run build
npm test
pnpm -C packages/node-plugin test
pnpm -C packages/delegate test
pnpm -C packages/delegate build   # 检查 plugins/dsh-delegate 与 packages/delegate/assets 零漂移
```

按改动范围补充：

| 改动范围 | 建议命令 |
| --- | --- |
| `docs/usage.md`（命令/排障/内置图） | `npm run skill:refs:check`（漂移则跑 `npm run skill:refs`） |
| `packages/node-plugin/` | `pnpm -C packages/node-plugin typecheck` 及对应测试 |
| `packages/delegate/` | `pnpm -C packages/delegate build` 与 `pnpm -C packages/delegate typecheck` |
| 单测迭代 | `node --test test/<file>.test.ts` |

> 测试套件**禁止调用真实模型**。`FAKE_NODE` 桩是常驻回归设施；涉及超时、契约缺失、verdict 红、合并冲突等失败路径与成功路径同等重要。

## 提交 Pull Request

1. 尽量先关联或新建一个 [Issue](https://github.com/yiwufen/lura/issues/new/choose)，说明问题背景或设计取舍。
2. 完整填写 [.github/pull_request_template.md](.github/pull_request_template.md) 中的各项内容，尤其是变更摘要、验证结果、风险与回滚方式。
3. 界面或交互变化请附对比截图或说明测试环境；纯文档或无交互变化可填写 `N/A` 并简述原因。
4. 如使用 AI 编码助手协助实现，请确保自己已理解改动并在本机完成验证。

## 获取帮助

- 使用问题、缺陷反馈与功能建议：通过 [Issue 模板](https://github.com/yiwufen/lura/issues/new/choose) 发起。
- 命令行与日常使用：[docs/usage.md](docs/usage.md)。
