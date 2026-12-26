# 节点代理协议（node-agent protocol）

> 节点执行体与编排器之间的运行时信令契约（v1.5 起）。双方**经本协议组合，不做集成**：双向零 import、互不内嵌对方内部知识。N1–N3 的必要性与职责见[设计 §10.9](./design.md)；supervisor 侧消费落点见[实现指南 §6.10](./implementation.md)。

---

## 1. 设计公理（守门条款——每次扩词前重查）

协议是双方唯一的耦合面。通信必然共享语言，耦合下界不可消除；解耦的任务是让共享面**比两侧实现都稳定**。四条公理：

1. **词汇物理化**：协议只承载物理事实（用量读数、turn 结束原因、消息投递）。编排语义（预算判断、收尾、路由）活在 payload 文本里或完全在消费方——**禁止向协议添加编排语义命令**（判定例：`inject` 合法；`wrapup`、`set_budget` 非法——后者把消费方的策略凝固进了协议，策略一变两侧同步改，即耦合的定义）。
2. **寻址环境化**：生产方不内嵌消费方的拓扑知识（路径、目录布局、命名空间）；连接参数经进程 env 传递，env 缺席 = 静默不激活。
3. **缺席无损（双向试金石）**：拔掉节点侧协议实现 → 编排器零正确性损失（黑盒是完备回退，AGENTS.md 不变量 4）；拔掉编排器 → 节点侧实现零存在负担（无 env 即静默、无副作用）。零 import、独立测试、独立发布都是本条的代码层推论。
4. **消费宽容**：两侧防御性解析——未知 `type`、未知字段、尾部截断半行一律忽略；`proto` 版本不识别时降级消费或不消费，永不报错。

---

## 2. 激活与寻址

编排器 spawn 节点进程时注入（进程 env，不走 `.env`——R5 纪律同先例）：

| env | 含义 | 方向 |
|---|---|---|
| `NODE_AGENT_EVENTS_FILE` | 上行 NDJSON 文件的绝对路径（append + fsync） | 节点 → 编排器 |
| `NODE_AGENT_CTRL_SOCKET` | 下行端点地址（M6 已实现：inject/cancel）。POSIX = unix socket 路径；Windows = named pipe `\\.\pipe\...`（ADR-020，Node net 同 API） | 编排器 → 节点 |
| `NODE_AGENT_INPUT_DIR` | 用户输入快照的物化目录（ADR-039：`manifest.json` + `files/*`，已校验）。节点侧在该 agent 首个模型请求前把图片送入宿主原生图片路径、普通文件以路径清单交给模型；读取、校验或入库失败即节点尝试失败，不得静默降级 | 编排器 → 节点 |

- 缺 `NODE_AGENT_EVENTS_FILE` → 节点侧协议实现完全静默（不写、不听，对宿主零干扰）；
- 路径与布局归编排器所有（当前约定 `<worktree>/.node-agent/events.jsonl` 与下行端点：POSIX `<worktree>/.node-agent/ctrl.sock`（超长回落临时目录）/ Windows named pipe `\\.\pipe\lura-ctrl-<run>-<inst>`，socket 文件路径进 git exclude），节点侧只知道 env 说了什么。
- Codex 桥接（`packages/codex-node-runner/`）同样只认这三个 env（`NODE_AGENT_INPUT_DIR` 缺席 = 无附件，桥接黑盒回退按 cwd 下的 `.lura-input/` 加 `--image`）；`ORCH_CODEX_*`（型号/深度/沙箱/人格等）是运行时适配器与桥接之间的私有装配参数，不属于本协议。
- Antigravity 桥接（`packages/agy-node-runner/`）同样只认这三个 env（`NODE_AGENT_INPUT_DIR` 缺席 = 无附件；增强路径经 ACP `image` content block 送图并执行单图 20 MiB / 合计 30 MiB 协议上限，黑盒回退 `agy -p` 不支持原生送图，含图时拒绝静默回退）；`ORCH_AGY_*` 是运行时适配器与桥接之间的私有装配参数，不属于本协议。

---

## 3. 上行（NDJSON 文件，append + fsync）

每行一个 JSON 对象，`t`（ISO 时间戳）所有行必带；崩溃后残留可读：

```jsonc
{"t":"…","proto":1,"type":"hello","impl":"@lura/node-runner@0.1.0","dsh":"0.1.1-rc.2"}
{"t":"…","type":"turn","n":3,"reason":"max-tokens"}
{"t":"…","type":"usage","turn":3,"tokens":{"uncachedInputTokens":123,"outputTokens":456,"cacheReadTokens":0,"cacheWriteTokens":0}}
{"t":"…","type":"tool","name":"bash","summary":"npm test"}
```

- **hello**：协议实现激活后立即发出；`proto` 为协议版本（正整数，当前 1）。消费方见到 hello 即切换增强模式，缺席即黑盒模式——不设窗口，事件驱动。
- **turn**：每次 turn/end 一行，`n` 为 turn 序号。**`reason` 语义由生产方定义、原样透传**——协议不做中立化改写（改写即信息损失 + 双倍翻译）。dsh 实现的值域 = `TurnEndReason.kind`（`completed`/`error`/`max-tokens`/`aborted`/`blocked`/`interrupted`）；映射为编排概念（如 `max-tokens → budget-exhausted`）是消费方 adapter 的职责，与协议无关。失败终态可带 `error`（可选）：宿主给出的错误文本（如 401、限额、模型拒绝），生产方折叠为单行并截断；消费方只把它呈现进归因文案（`exited.detail.message`），不做语义判断。
- **usage**：`tokens` 为数字字典，字段名与口径由生产方定义（dsh 实现 = token-meter 累计投影：`uncachedInputTokens`/`outputTokens`/`cacheReadTokens`/`cacheWriteTokens`；codex 与 agy 实现同名同形）；消费方容忍未知字段。
- **tool**：观测流（增强件）；`summary` 为短摘要文本。**指针纪律**：协议永不内联制品内容。

扩词规则：新增 `type` 须经 §1 公理 1 审查，且 `proto` 递增。

---

## 4. 下行（端点寻址：POSIX unix socket / Windows named pipe，M6 已实现；ADR-020 双形）

每行一个 JSON 命令；节点侧实现监听 `NODE_AGENT_CTRL_SOCKET`（存在时）：

```jsonc
{"cmd":"inject","text":"<投递给节点内模型的消息文本——语义全部在此文本里>"}
{"cmd":"cancel"}
```

- `inject` = 投递一条消息的物理动作（dsh 实现为 `agent.followup`，轮次边界生效）；`cancel` = 请求中止当前活动（dsh 实现为 `agent.cancel` + 结构化退出）。**命令集封闭**：编排语义（"预算将尽请收尾"）只活在 `text` 里，协议不认识它。
- 节点侧回复：`{"ok":true}` / `{"ok":false,"error":"…"}`。消费方以 `ok === true` 判定投递事实（`node_injected.delivered`）；`ok:false`、坏回复、无回复一律记为未投递——事实不伪称。

---

## 5. 消费规则

- **唯一翻译点**：协议消息 → 编排器内部事件（`node_hello`/`node_usage` 等）的映射收敛在消费方单一模块；内部 schema 演进永不牵动本协议。
- 版本不识别：消费兼容部分或整体忽略（降级为黑盒），不报错。
- 尾部截断半行可弃；折叠以最后**完整**行为权威。

---

## 6. 参考实现

- 节点侧：`packages/node-plugin/`（`@lura/node-runner`，cordis 函数插件形态）；
- 节点侧（Codex 运行时同构实现）：`packages/codex-node-runner/`（随主包分发的桥接进程，以 `codex app-server --stdio` 为宿主：上行 hello/usage/turn/tool 同形，下行 inject→`turn/steer`、cancel→`turn/interrupt`；零 import dsh。FAKE 夹具 `test/fixtures/fake-codex.mjs` 按同一协议实现）；
- 节点侧（Antigravity 运行时同构实现）：`packages/agy-node-runner/`（随主包分发的桥接进程，以 `agy acp` 为宿主：上行 hello/usage/turn/tool 同形，下行 inject→运行中 `session/prompt` steering、cancel→`session/cancel`，并自动受理 `session/request_permission`；零 import dsh。FAKE 夹具 `test/fixtures/fake-agy.mjs` 按同一协议实现）；
- 编排侧消费：`src/scheduler/nodeevents.ts`（唯一翻译点）；
- FAKE 桩（Lura 测试设施）的 plugin 行为按本文档实现——桩与真插件是同一协议的两个实现，**理解漂移只能靠真模型冒烟的实握手对账**。

---

*文档版本：v1.2（proto 不变：hello/turn/usage/tool 上行 + inject/cancel 下行；v1.2 增 `NODE_AGENT_INPUT_DIR`，ADR-039）· 定稿先于代码（2026-09-01）。*
