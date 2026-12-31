## 关联 Issue

<!-- 如有相关 Issue，请填写 Closes #123 或 Refs #123 -->

## 变更类型

- [ ] 功能新增（feat）
- [ ] 缺陷修复（fix）
- [ ] 文档 / 社区规范（docs）
- [ ] 构建 / CI / 维护（chore / ci / refactor / test）

<!-- 若为 fix，请注明缺陷分流类别（见 AGENTS.md）：实现缺陷 / 契约缺口 / 读面缺口 -->

## 变更摘要与原因

<!-- 简述改了什么、为什么这样改，以及用户能感知到的前后变化 -->

## 验证方式

<!-- 写明实际执行过的本地检查与结果，例如：
- npm run build
- npm test
- pnpm -C packages/node-plugin test
- pnpm -C packages/delegate test
- pnpm -C packages/delegate build（产物零漂移）
- npm run skill:refs:check
-->

## 界面/行为变化证明

<!-- 涉及 UI 或交互变更时请附截图或说明；纯后端/文档/无交互变化填 N/A 并简述原因 -->

## 风险与回滚

<!-- 可能影响哪些用户或场景（兼容旧 run / 跨平台 / 运行时桥接 / 权限等），以及如何回滚 -->

## 检查清单

- [ ] 改动范围聚焦，不包含无关修改
- [ ] 未在普通 PR 中夹带版本号变更或 tag 改动
- [ ] 未新增运行时依赖（或已按规则完成讨论与 `test/invariants.test.ts` 更新）
- [ ] 测试套件未引入真实模型调用
- [ ] 改了 `docs/usage.md` 的相关章节时，已运行 `npm run skill:refs`
- [ ] 改了 `packages/delegate` 时，已运行 `pnpm -C packages/delegate build` 并提交产物
- [ ] 相关文档与用户可见说明已同步（或无需更新）
