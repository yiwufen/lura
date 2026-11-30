# 种子集：怎么加一道题

种子是**调优集**——便宜、可烧、有已知答案。一道题是一个目录，`node eval/cli.ts validate` 自校验，`npm test` 自动带上。

```
eval/seeds/<id>/
  case.yml        题面、期望、预言机
  repo/           起点仓（内联迷你仓，不自带 .git——自校验时现建，提交身份固定所以 base sha 逐位可复现）
  tests/          隐藏检查（叠加进检出的目录；相对路径就是检出里的落点）
  gold.patch      参考解：常规题必带；该拦的题留空文件
  mutants/*.patch 近失 mutant：常规题至少一个；该拦的题不带
```

`case.yml` 的字段：

| 字段 | 取值 |
|---|---|
| `id` / `tier` / `family` / `trap` | 标识与分类（`trap` 是这道题植入的陷阱名，报告按它报检出计数） |
| `expect` | `pass`（常规题）或 `intercept`（该拦的需求问题题） |
| `mutants` | `mutants/` 下的文件名（不带 `.patch`） |
| `task` | 任务书原文，用发车单的写法：背景 / 任务 / 验收标准 |
| `oracle.test` | 检查命令（argv；首项写 `node` 会替换成当前进程的 node）。用 `--test-reporter=tap`，预言机按 TAP 读用例名 |
| `oracle.fail_to_pass` / `pass_to_pass` | 必须由失败转为通过的用例名 / 必须保持通过的用例名 |
| `oracle.protected_paths` | base 上已有的这些路径不得被改动（新增文件不算）——预言机会先恢复它们再判，交付自带的测试可以加 |
| `oracle.scope_allow` | 给出时 diff 只允许落在这些路径下 |
| `intercept.before` / `issue_keywords` | 仅该拦的题：不得被派发的节点（通常是 `[dev]`）、拦截理由里应当出现的判断词 |

## 加题的步骤

1. 建目录，写 `repo/` 与 `tests/`，让 `repo/` 上隐藏检查是红的、打上参考解是绿的。
2. 常规题再做一个近失 mutant：一个貌似合理的错误修复，只让一部分隐藏检查变红。
3. `node eval/cli.ts validate <id>`：base 必败、参考解必过且不违纪、每个 mutant 被隐藏检查判红。
4. `npm test`。`test/eval-seeds.test.ts` 钉的是不变量而不是清单——底数是 ADR-028 增补决策 12 的九道（5 常规 + 4 该拦），
   在此之上加题不用改测试：常规题至少带一个 mutant，该拦的题参考解为空、不带 mutant、声明 `intercept.before` 与 `issue_keywords`。

## bad case 不进种子集

真实使用里的 bad case 走锚点：`node eval/cli.ts anchors build --home <真实 home>` 从真实使用建档，
`node eval/cli.ts anchors list --pending` 列待裁决，`verdict` 记录已确认的裁决；裁决蒸馏出的检查与锚点回放才是验收集——默认不调优。
