/**
 * FAKE composer 图制品常量（M22 起共享）：node.ts（FAKE_NODE 桩）与 studio.ts（FAKE_STUDIO 桩）
 * 共用——node.ts 顶层自执行不可被 import，常量落本模块单一来源。
 */

/** 单节点基线图 */
export const COMPOSE_SINGLE_GRAPH =
  'graph: single@1.0.0\n' +
  'nodes:\n' +
  '  deliver: { preset: generalist@1.x, produces: [patch] }\n' +
  'retry:\n' +
  '  deliver: { max: 1, on: [crash] }\n';

// §8.27-6 处置①（D-12）：契约随发行版 presets/ 对齐——coder@2.x 起 consumes 含 arch，
// 图里必须有 architecture 节点，否则对 presets install 后的 home 静态验证必拒
export const COMPOSE_FLOW_GRAPH =
  'graph: flow@1.1.0\n' +
  'nodes:\n' +
  '  requirement: { preset: req-analyst@1.x, produces: [spec] }\n' +
  '  architecture: { preset: arch@1.x, consumes: [spec], produces: [arch] }\n' +
  '  coding: { preset: coder@2.x, consumes: [spec, arch], produces: [patch] }\n' +
  '  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }\n' +
  'edges:\n' +
  '  - { from: requirement, to: architecture }\n' +
  '  - { from: [requirement, architecture], to: coding }\n' +
  '  - { from: [requirement, coding], to: testing }\n';

/** 不合法图（验证必拒样本：未知 preset + 悬空边） */
export const COMPOSE_INVALID_GRAPH =
  'graph: broken@1.0.0\nnodes:\n  deliver: { preset: ghost@1.x, produces: [patch] }\nedges:\n  - { from: missing, to: deliver }\n';
