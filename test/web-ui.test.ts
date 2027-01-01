import { runtimeAuthSteps } from '../src/web/ui/view-run.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHash, hrefGraphsId } from '../src/web/ui/router.ts';
import { relativeTimeLabel, dotClass } from '../src/web/ui/util.ts';
import { escapeHtml, truncate, debounce, phaseClass, taskExcerpt, splitUsage, fmtDuration, failureKindLabel, instsStatLabel, runtimeLabel, runtimeTag } from '../src/web/ui/util.ts';
import { layoutGraph, aggregateInsts, graphSVG } from '../src/web/ui/graph.ts';
import { specOf, outputLine, fmtTokenCap, presetDescLine } from '../src/web/ui/nodeinfo.ts';
import { effectiveModel, effectiveEffort, shortModel, launchModelTags, runNodeModelTags, runNodeParamTags, overrideBodyFields, visionOverrideWarning } from '../src/web/ui/graphConfig.ts';
import { renderMarkdown } from '../src/web/ui/markdown.ts';
import { partitionRuns } from '../src/web/ui/view-dashboard.ts';
import { searchExcerpt, searchRun, sortProjectsByActivity } from '../src/web/ui/sidebar.ts';
import { parseArchivedList, filterVisible } from '../src/web/ui/projectArchive.ts';
import { RUN_PAGE_SIZE, parseArchivedRunKeys, filterArchivedRuns, pageSlice, paginateRuns, runArchiveKey } from '../src/web/ui/runArchive.ts';
import { filterVisibleGraphs, GRAPH_ARCHIVE_STORAGE_KEY, GRAPH_ARCHIVE_CHANGED_EVENT } from '../src/web/ui/graphArchive.ts';
import { attachmentRejectionNotice, parseLaunchDraft, planAttachmentAdditions, withImageExtension } from '../src/web/ui/launchDraft.ts';
import { buildLaunchFormData, launchUsesMultipart } from '../src/web/ui/launchUpload.ts';
import { clearStudioDraft, readStudioDraft, saveStudioDraft, studioDraftKey } from '../src/web/ui/studioDraft.ts';
import { ARCHIVE_STORAGE_KEY } from '../src/web/ui/projectArchive.ts';
import { slugOfDir, dupStateOf, dupStateOfSlug, crumbsOf, volumeRootOf } from '../src/web/ui/addProject.ts';
import { slugOfUrl } from '../src/slug.ts';
import { convergeRows } from '../src/web/ui/view-session.ts';
import { branchChoices, DEFAULT_BASE, startupFeedback } from '../src/web/ui/launchForm.ts';
import { credentialSteps, launchGuide } from '../src/web/ui/launchCheck.ts';
import { inputVisionSummary } from '../src/web/input-vision-summary.ts';
import { automaticGraph, graphChoices } from '../src/web/ui/graphChoices.ts';
import { planningNote } from '../src/web/ui/planning.ts';
import {
  attemptExplanation, canCheckAuth, exitReasonLabel, failureHint, failureResult, failureSummary, planningRejection,
  sessionEvidence, unavailableSession,
} from '../src/web/ui/failure.ts';
import { integrationChips, exitLabels, deliveryAction } from '../src/web/ui/integration.ts';
import type { ChatRow } from '../src/web/dshsessions.ts';
import type { GraphDoc } from '../src/graph/schema.ts';
import type { RunDetail } from '../src/web/ui/api.ts';
import type { Integration } from '../src/repo/integration.ts';
import { evidenceRows, parseVerdictEvidence } from '../src/report/evidence.ts';
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_NAME_CHARS, MAX_INPUT_BYTES } from '../src/task-input/contract.ts';

/** 前端纯函数单测（M19 刀 2/刀 3）：只 import 零 DOM 依赖模块——DOM 交互由浏览器验收覆盖 */

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const mkDoc = (
  nodes: string[],
  edges: { from: string | readonly string[]; to: string; when?: string }[],
  rest: Partial<Pick<GraphDoc, 'failureRoutes' | 'interrupts'>> = {},
): GraphDoc => ({
  name: 't',
  version: '1.0.0',
  nodes: Object.fromEntries(
    nodes.map((n) => [n, { preset: { id: 'p', range: '1.x', raw: 'p@1.x' }, consumes: [], produces: ['x'] }]),
  ),
  edges: edges.map((e) => ({
    from: Array.isArray(e.from) ? e.from : [e.from],
    to: e.to,
    ...(e.when !== undefined ? { when: e.when } : {}),
  })),
  failureRoutes: [],
  interrupts: [],
  retry: {},
  ...rest,
});

test('web-ui graph 布局：最长路径分层 + fan-in 取最长 + 回边不参与', () => {
  const lin = layoutGraph(mkDoc(['a', 'b', 'c'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }]));
  assert.equal(lin.a!.layer, 0);
  assert.equal(lin.b!.layer, 1);
  assert.equal(lin.c!.layer, 2);
  // 最长路径：a→b→c 与直达边 a→c 并存，c 取最长路径层深 2（非直达的 1）
  const dia = layoutGraph(
    mkDoc(['a', 'b', 'c'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'a', to: 'c' }]),
  );
  assert.equal(dia.c!.layer, 2);
  // fan-in：[b,c]→d 取成员最大层 +1；同层按声明顺序纵向排
  const fan = layoutGraph(
    mkDoc(['a', 'b', 'c', 'd'], [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: ['b', 'c'], to: 'd' }]),
  );
  assert.equal(fan.d!.layer, 2);
  assert.equal(fan.b!.row, 0);
  assert.equal(fan.c!.row, 1);
  // failure_routes 不参与分层；仅被回边 goto 引用的节点无数据入边 → 层 0
  const routed = layoutGraph(
    mkDoc(['a', 'b', 'resolve'], [{ from: 'a', to: 'b' }], {
      failureRoutes: [
        { scope: { kind: 'edge', from: 'a', to: 'b' }, on: { raw: 'verdict:red', kind: 'verdict', value: 'red' }, goto: 'resolve', with: [] },
      ],
    }),
  );
  assert.equal(routed.b!.layer, 1);
  assert.equal(routed.resolve!.layer, 0);
  // 多入口：无入边节点均层 0
  const two = layoutGraph(mkDoc(['r1', 'r2', 'x'], [{ from: 'r1', to: 'x' }]));
  assert.equal(two.r2!.layer, 0);
  assert.equal(two.r1!.layer, 0);
});

test('web-ui graph 聚合：相位优先级（failed 最先）/ 轨数 / attempt 最大值 / token join', () => {
  const mk = (node: string, phase: string, over: Partial<RunDetail['insts'][number]> = {}): RunDetail['insts'][number] => ({
    inst: `${node}-1`,
    node,
    attempt: 1,
    phase,
    ...over,
  });
  const m = aggregateInsts([
    mk('coding', 'succeeded', { inst: 'coding-1', attempt: 1, usage: '12k' }),
    mk('coding', 'succeeded', { inst: 'coding-2', slot: 1, attempt: 2, usage: '8k' }),
    mk('coding', 'failed', { inst: 'coding-3', slot: 2, attempt: 3 }),
    mk('deploy', 'running'),
    mk('req', 'ready'),
  ]);
  assert.equal(m.get('coding')?.phase, 'failed', '任一失败即红');
  assert.equal(m.get('coding')?.tracks, 3, '实例数 = fanout 轨数');
  assert.equal(m.get('coding')?.attempt, 3);
  assert.equal(m.get('coding')?.token, '12k/8k tok', 'usage 总量 join + 单个 tok 后缀（非数值不加总）');
  assert.equal(m.get('deploy')?.phase, 'running');
  assert.equal(m.get('req')?.phase, 'ready');
  // 聚合优先序走词表（ADR-019）：orphan 压过 succeeded/ready（待收敛压过已就绪），让位 running/failed
  const mixed = aggregateInsts([
    mk('ux', 'succeeded'),
    mk('ux', 'orphan', { inst: 'ux-2', attempt: 2 }),
  ]);
  assert.equal(mixed.get('ux')?.phase, 'orphan', 'orphan 优先于 succeeded');
  const calm = aggregateInsts([mk('ux', 'orphan'), mk('ux', 'running', { inst: 'ux-3', attempt: 3 })]);
  assert.equal(calm.get('ux')?.phase, 'running', '有真在跑优先显示在跑');
});

test('web-ui graph 聚合：fmtTokens 全格式 → token 只留总量（框内不再常态省略号）+ tokenDetail 悬停全文', () => {
  const mk = (inst: string, usage: string): RunDetail['insts'][number] => ({
    inst,
    node: 'ux',
    attempt: 1,
    phase: 'succeeded',
    usage,
  });
  const full = '8.9M tok（in 12.3k / out 4.5k / cacheR 8.9M / cacheW 0）';
  const one = aggregateInsts([mk('ux-1', full)]);
  assert.equal(one.get('ux')?.token, '8.9M tok', '单轨 = 总量 + tok（四桶分项不进框）');
  assert.equal(one.get('ux')?.tokenDetail, full, '悬停全文 = fmtTokens 原串（分项可还原）');
  const two = aggregateInsts([mk('ux-1', full), mk('ux-2', '8.0M tok（in 10k / out 4k / cacheR 8.0M / cacheW 0）')]);
  assert.equal(two.get('ux')?.token, '8.9M/8.0M tok', '多轨总量 join + 单个 tok 后缀');
  assert.equal(
    two.get('ux')?.tokenDetail,
    `${full} | 8.0M tok（in 10k / out 4k / cacheR 8.0M / cacheW 0）`,
    '多轨全文 join（title 悬停逐轨可读）',
  );
});

/** dev-flow@1.3.0 全特性样张（与 graphs/dev-flow@1.3.0.yml 同形）：刀 3 浏览器验收同款 */
function devFlowDoc(): GraphDoc {
  return {
    name: 'dev-flow',
    version: '1.3.0',
    nodes: {
      requirement: { preset: { id: 'req-analyst', range: '1.x', raw: 'req-analyst@1.x' }, consumes: [], produces: ['spec'] },
      architecture: { preset: { id: 'arch', range: '1.x', raw: 'arch@1.x' }, consumes: ['spec'], produces: ['arch'] },
      coding: { preset: { id: 'coder', range: '2.x', raw: 'coder@2.x' }, consumes: ['spec', 'arch'], produces: ['patch'], fanout: { source: 'arch', count: 'work_packages' } },
      testing: { preset: { id: 'tester', range: '1.x', raw: 'tester@1.x' }, consumes: ['spec', 'patch'], produces: ['test-report'] },
      resolve: { preset: { id: 'conflict-resolver', range: '1.x', raw: 'conflict-resolver@1.x' }, consumes: ['patch'], produces: ['patch'] },
      deploy: { preset: { id: 'deployer', range: '1.x', raw: 'deployer@1.x' }, consumes: ['patch', 'test-report'], produces: ['deploy-record'] },
    },
    edges: [
      { from: ['requirement'], to: 'architecture' },
      { from: ['requirement', 'architecture'], to: 'coding' },
      { from: ['requirement', 'coding'], to: 'testing' },
      { from: ['coding', 'testing'], to: 'deploy', when: 'verdict:green' },
    ],
    failureRoutes: [
      { scope: { kind: 'edge', from: 'coding', to: 'testing' }, on: { raw: 'verdict:red', kind: 'verdict', value: 'red' }, goto: 'coding', with: ['test-report'], max: 2 },
      { scope: { kind: 'edge', from: 'coding', to: 'testing' }, on: { raw: 'conflict', kind: 'conflict' }, goto: 'resolve', with: [] },
    ],
    interrupts: [{ edge: { from: 'testing', to: 'deploy' }, on: { raw: 'manual-confirm', kind: 'manual-confirm' } }],
    retry: {},
  };
}

test('web-ui graph SVG：dev-flow 样张分层与标记（刀 3 验收断言）', () => {
  const doc = devFlowDoc();
  const pos = layoutGraph(doc);
  assert.deepEqual(
    Object.fromEntries(Object.entries(pos).map(([n, p]) => [n, p.layer])),
    { requirement: 0, resolve: 0, architecture: 1, coding: 2, testing: 3, deploy: 4 },
    '最长路径分层：仅回边可达的 resolve 落层 0',
  );
  assert.ok(pos.requirement!.row === 0 && pos.resolve!.row === 1, '同层 L0 按声明顺序：requirement 上 resolve 下');

  const overlay = new Map([
    ['requirement', { phase: 'succeeded', tracks: 1, attempt: 1, token: '1k' }],
    ['coding', { phase: 'failed', tracks: 3, attempt: 2, token: '12k/8k' }],
  ]);
  const svg = graphSVG(doc, overlay, { gates: [], routes: [] });
  assert.ok(svg.includes('>requirement</text>') && svg.includes('>deploy</text>'), '节点名呈现');
  assert.ok(svg.includes('coder@2.x · fanout'), 'preset + fanout 声明标记');
  // 条件和门禁同列分开，原始谓词悬停可读。
  assert.ok(svg.includes('class="gwhen"') && svg.includes('>验证通过</text>') && svg.includes('<title>when verdict:green</title>'), '条件标签与原始谓词');
  assert.ok(svg.includes('class="ggate"') && svg.includes('>人工门禁</text>') && svg.includes('<title>人工门禁 manual-confirm'), '门禁文字与触发条件');
  assert.ok(svg.includes('on verdict:red → coding ×max2 · with: test-report'), '回边标签 on/goto/max/with');
  assert.ok(svg.includes('on conflict → resolve'), '第二条回边');
  assert.ok(svg.includes('×3 · att2 · 12k/8k'), '执行叠加行：轨数/attempt/token');
  assert.ok(svg.includes('gnode gn-ok') && svg.includes('gnode gn-fail'), '着色 class 随聚合相位');
  assert.ok(!svg.includes('groute-on') && !svg.includes('ggate-on'), '未触发不高亮');

  const fired = graphSVG(doc, new Map(), {
    gates: [{ from: 'testing', to: 'deploy' }],
    routes: [{ from: 'testing', to: 'coding', on: 'verdict:red' }],
  });
  assert.ok(fired.includes('groute-on'), '触发过的回边实线红（routed 事件键：from=触发端 to=goto on=raw）');
  assert.ok(fired.includes('ggate-on') && fired.includes('（已触发）'), 'interrupt_fired 入 gates ⇒ 门禁标记点亮');
});

test('web-ui graph SVG：全部文本过 escapeHtml（innerHTML 注入防护）', () => {
  const svg = graphSVG(mkDoc(['a'], []), new Map([['a', { tracks: 2, attempt: 1, token: '<x>&"' }]]), {
    gates: [],
    routes: [],
  });
  assert.ok(!svg.includes('<x>'), '未转义尖括号不得出现');
  assert.ok(svg.includes('&lt;x&gt;&amp;&quot;'), 'usage 文本已转义');
});

test('web-ui graph SVG：节点带 data-node 锚点 + 选中态 gsel 只落命中节点（刀 2b 交互锚）', () => {
  const agg = new Map<string, Parameters<typeof graphSVG>[1]>([['a', { tracks: 1, attempt: 1 }]]);
  const svg = graphSVG(mkDoc(['a', 'b'], [{ from: 'a', to: 'b' }]), agg, { gates: [], routes: [] }, 'b');
  assert.ok(svg.includes('data-node="a"') && svg.includes('data-node="b"'), '全部节点带 data-node');
  assert.ok(svg.includes('class="gnode gsel" data-node="b"'), '选中节点追加 gsel');
  assert.ok(!svg.includes('gsel" data-node="a"'), '未选中节点无 gsel');
  const plain = graphSVG(mkDoc(['a'], []), new Map(), { gates: [], routes: [] });
  assert.ok(plain.includes('class="gnode" data-node="a"'), '无叠加无选中时裸 class');
});

test('web-ui graph SVG：节点实际模型标注（.gmodel）——有标注四行/无标注三行（图库不传标注）', () => {
  const doc = mkDoc(['a', 'b'], [{ from: 'a', to: 'b' }]);
  const overlay = new Map([['a', { tracks: 1, attempt: 1, phase: 'succeeded' as const, token: '1k' }]]);
  const tags: Parameters<typeof graphSVG>[4] = { a: 'deepseek-v4-flash', b: 'deepseek-v4-flash-vision-exp' };
  const tagged = graphSVG(doc, overlay, { gates: [], routes: [] }, null, tags);
  assert.ok(tagged.includes('class="gmodel"'), '模型标注行 .gmodel 存在');
  assert.ok(tagged.includes('>deepseek-v4-flash</text>'), '未声明变体的节点 = 缺省档实际型号');
  assert.ok(tagged.includes('>deepseek-v4-flash-vision-exp</text>'), '声明变体的节点 = 变体档实际型号（真实型号非变体名 vision）');
  assert.ok(tagged.includes('<title>deepseek-v4-flash-vision-exp</title>'), '型号行悬停 title（触顶越框时悬停可读）');
  assert.ok(tagged.includes('height="94"'), '有标注的图节点框增高到 94 容纳第四行');
  assert.ok(tagged.includes('width="190"'), '最长型号 28 字符 → 节点框放宽到 190（型号行不截断不越框）');
  assert.ok(!tagged.includes('vision 模型档'), '标注是实际型号名，不是模型档/变体名');
  // 短型号适配默认宽度，未标注时同宽。
  const short = graphSVG(doc, overlay, { gates: [], routes: [] }, null, { a: 'deepseek-v4-flash', b: 'deepseek-v4-flash' });
  assert.ok(short.includes('width="168"'), '短型号不触发放宽（原宽可容纳）');
  // 无标注调用（图库/图工坊预览）输出与缺省完全一致：几何 76、无 gmodel 行、叠加仍在第三行
  const plain = graphSVG(doc, overlay, { gates: [], routes: [] });
  assert.ok(!plain.includes('gmodel'), '无标注调用零变化（不含 gmodel 行）');
  assert.ok(plain.includes('height="76"'), '无标注时容纳三行');
  assert.ok(plain.includes('width="168"'), '无标注时保持默认框宽');
  assert.ok(plain.includes('class="goverlay"') && plain.includes('>1k</text>'), '无标注调用叠加行原样');
  assert.ok(!plain.includes('gparam'), '不传参数标注 = 无 .gparam 行（几何与缺省一致）');
});

test('web-ui graph SVG：节点参数覆盖标注（.gparam，ADR-038）——型号行下另占一行，框随之增高/放宽', () => {
  const doc = mkDoc(['a', 'b'], [{ from: 'a', to: 'b' }]);
  const fired = { gates: [], routes: [] };
  const overlay = new Map([['a', { tracks: 1, attempt: 1, phase: 'succeeded' as const, token: '1k' }]]);
  const paramTags = { a: '深度 max · ≤60k · ⏱20m' };
  // 只有参数覆盖：preset 行下直接画 .gparam（型号行缺席不占位），框高 76 + 18
  const paramOnly = graphSVG(doc, overlay, fired, null, undefined, paramTags);
  assert.ok(paramOnly.includes('class="gparam"') && paramOnly.includes('>深度 max · ≤60k · ⏱20m</text>'), '参数行原文');
  assert.ok(paramOnly.includes('<title>深度 max · ≤60k · ⏱20m</title>'), '悬停 title 带全文（窄图截断时可读）');
  assert.ok(paramOnly.includes('height="94"'), '仅参数行：框高 94');
  assert.ok(!paramOnly.includes('class="gmodel"'), '无型号标注不画型号行');
  assert.ok(paramOnly.includes('width="173"'), '参数行比缺省框宽 → 放宽到 173（整行不截断）');
  // 型号 + 参数：两行各占一行（76 + 36），参数行在型号行之后
  const both = graphSVG(doc, overlay, fired, null, { a: 'deepseek-v4-flash', b: 'deepseek-v4-flash' }, paramTags);
  assert.ok(both.includes('height="112"'), '型号 + 参数：框高 112');
  assert.ok(both.indexOf('class="gmodel"') < both.indexOf('class="gparam"'), '参数行紧跟型号行');
  // 五列紧凑图：参数行按框宽截断，title 仍带全文
  const wide = mkDoc(['a', 'b', 'c', 'd', 'e'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }, { from: 'd', to: 'e' }]);
  const compact = graphSVG(wide, new Map(), fired, null, undefined, { a: '深度 max · ≤60k · ⏱20m' });
  assert.ok(compact.includes('<title>深度 max · ≤60k · ⏱20m</title>') && !compact.includes('>深度 max · ≤60k · ⏱20m</text>'), '紧凑框 136 宽容不下整行 → 截断，title 兜底');
  assert.ok(compact.includes('height="94"'), '紧凑图同样为参数行增高');
});

test('web-ui graph SVG：文本与框宽兼容——常态无省略号，长名放宽/截断由 title 悬停兜底', () => {
  const usage = '8.9M tok（in 12.3k / out 4.5k / cacheR 8.9M / cacheW 0）';
  const doc = mkDoc(['ux'], []);
  const insts = (n: number): RunDetail['insts'] =>
    Array.from({ length: n }, (_, i) => ({ inst: `ux-${i}`, node: 'ux', attempt: 1, phase: 'succeeded', usage }));
  // 单轨紧凑总量（8 字符）远小于框内宽 → 叠加行不再出现常态省略号（旧行为 truncate 14 恒带 …）
  const calm = graphSVG(doc, aggregateInsts(insts(1)), { gates: [], routes: [] });
  assert.ok(calm.includes('>8.9M tok</text>'), '叠加行 = 紧凑总量');
  assert.ok(!calm.includes('…</text>'), '常态内容零省略号');

  // 长节点名：框按名放宽、触顶 212 上限；超内宽的名字截断显示，title/data-node 保全名
  const longName = 'deploy-canary-watcher-eu-west';
  const wide = graphSVG(mkDoc([longName, 'ok'], [{ from: longName, to: 'ok' }]), new Map(), { gates: [], routes: [] });
  assert.ok(wide.includes('width="212"'), '29 字符名触顶，框放宽到 212');
  assert.ok(wide.includes('>deploy-canary-watcher-e…</text>'), '按字形宽度截断，留出省略号空间');
  assert.ok(wide.includes(`<title>${longName}</title>`), '名行悬停还原全名');
  assert.ok(wide.includes(`data-node="${longName}"`), '交互锚点 data-node 不受显示截断影响');
  assert.ok(wide.includes('<title>p@1.x</title>'), 'preset 行悬停 = 未截断声明原文');

  // 多轨长 token：截断只是长尾兜底，悬停带回 tokenDetail（四桶分项逐轨全文）
  const busy = graphSVG(doc, aggregateInsts(insts(5)), { gates: [], routes: [] });
  assert.ok(busy.includes('…</text>'), '5 轨 join 超内宽 → 截断兜底');
  assert.ok(busy.includes(`<title>${usage} | 8.9M`), '叠加行悬停 = tokenDetail 分项全文');
});

test('web-ui markdown：先转义后替换——注入字符全部实体化（XSS 基础）', () => {
  const html = renderMarkdown('**<script>alert(1)</script>** `<img onerror="x">`');
  assert.ok(!html.includes('<script>') && !html.includes('<img'), '原文注入字符不得存活');
  assert.ok(html.includes('<strong>&lt;script&gt;alert(1)&lt;/script&gt;</strong>'), '粗体作用于已转义文本');
  assert.ok(html.includes('<code>&lt;img onerror=&quot;x&quot;&gt;</code>'), '行内代码内容保持转义');
});

test('web-ui markdown：围栏代码块（语言行剥除/未闭合容忍）+ 段内换行 + 列表', () => {
  const html = renderMarkdown('要点：\n先看 `ts` 片段\n\n```ts\nconst x = 1;\n```\n\n- 功能点 A\n- 功能点 B\n\n1. 步骤一\n2. 步骤二');
  assert.ok(html.includes('<p>要点：<br>先看 <code>ts</code> 片段</p>'), '段内单换行 → br');
  assert.ok(html.includes('<pre><code>const x = 1;</code></pre>'), '围栏代码块，语言行 ts 剥除');
  assert.ok(html.includes('<ul><li>功能点 A</li><li>功能点 B</li></ul>'), '无序列表聚组');
  assert.ok(html.includes('<ol><li>步骤一</li><li>步骤二</li></ol>'), '有序列表聚组');
  const torn = renderMarkdown('流式中\n```md\n**还没写完');
  assert.ok(torn.includes('<pre><code>**还没写完</code></pre>'), '未闭合围栏容忍到文末且内容不替换');
  assert.ok(renderMarkdown('普通文本').includes('<p>普通文本</p>'), '纯文本成段');
  assert.equal(renderMarkdown(''), '', '空文本零输出');
});

test('web-ui markdown：块级构造——标题/表格/引用/分隔线（真实会话档高频形态）', () => {
  const html = renderMarkdown([
    '已交付。',
    '',
    '## 问题与改法',
    '',
    '| 位置 | 改动 |',
    '|---|---|',
    '| `src/web/server.ts` | 新增 listVolumes() |',
    '| 弹层 | 位置行 chip |',
    '',
    '### 明细',
    '',
    '> 引用一行',
    '> 引用二行',
    '',
    '---',
  ].join('\n'));
  assert.ok(html.includes('<h2>问题与改法</h2>'), '## 出标题而非字面井号');
  assert.ok(html.includes('<h3>明细</h3>'), '三级标题');
  assert.ok(html.includes('<table><thead><tr><th>位置</th><th>改动</th></tr></thead>'), '管道表格出表头，分隔行不呈现');
  assert.ok(html.includes('<tr><td><code>src/web/server.ts</code></td><td>新增 listVolumes()</td></tr>'), '单元格内行内代码照常渲染');
  assert.equal((html.match(/<td>/g) ?? []).length, 4, '两行两列 = 4 个单元格');
  assert.ok(html.includes('<blockquote>引用一行<br>引用二行</blockquote>'), '引用聚组');
  assert.ok(html.includes('<hr>'), '分隔线');
  assert.ok(!/^\|/m.test(html.replace(/<\/?t[rdh]+>/g, '')), '表格分隔行 `|---|` 不得残留在文本里');

  // 列对齐（分隔行冒号）落到 CSS 类
  const aligned = renderMarkdown('| 名称 | 量 |\n|:---|---:|\n| a | 12 |');
  assert.ok(aligned.includes('<th class="ta-r">量</th>') && aligned.includes('<td class="ta-r">12</td>'), '右对齐列');
  // 正文里出现单个竖线不应被当成表格（下一行不是分隔行）
  const notTable = renderMarkdown('用 A | B 表示\n\n普通段落');
  assert.equal((notTable.match(/<table>/g) ?? []).length, 0, '无分隔行不成表');
  assert.ok(notTable.includes('<p>用 A | B 表示</p>'), '含竖线的正文原样成段');
});

test('web-ui markdown：列表缩进嵌套 + 项内续行折叠进同一项', () => {
  const html = renderMarkdown([
    '- 顶层 A',
    '  续行文字',
    '  - 子项 A1',
    '  - 子项 A2',
    '- 顶层 B',
  ].join('\n'));
  assert.ok(
    html.includes('<ul><li>顶层 A<br>续行文字<ul><li>子项 A1</li><li>子项 A2</li></ul></li><li>顶层 B</li></ul>'),
    '缩进子列表挂回父项、续行并入同项（不另起段落）',
  );
  assert.equal((html.match(/<p>/g) ?? []).length, 0, '整段列表不产生游离段落');

  const mixed = renderMarkdown('- 无序项\n1. 有序项');
  assert.ok(mixed.includes('<ul><li>无序项</li></ul><ol><li>有序项</li></ol>'), '同层换序标另起列表');

  const cellInjection = renderMarkdown('| a | b |\n|---|---|\n| <img src=x> | **粗** |');
  assert.ok(!cellInjection.includes('<img'), '单元格内容同样先转义');
  assert.ok(cellInjection.includes('<td>&lt;img src=x&gt;</td><td><strong>粗</strong></td>'), '单元格内粗体作用于已转义文本');
});

test('web-ui 路由：会话式壳路由（run/节点会话/studio）+ 未知回退 + 解码', () => {
  assert.deepEqual(parseHash(''), { view: 'dashboard' });
  assert.deepEqual(parseHash('#/'), { view: 'dashboard' });
  assert.deepEqual(parseHash('#/studio'), { view: 'studio' });
  assert.deepEqual(parseHash('#/studio/stabc123'), { view: 'studioSession', id: 'stabc123' }, '图工坊会话子路由（M22）');
  assert.deepEqual(parseHash('#/graphs'), { view: 'graphs' }, '图库路由（M21）');
  assert.deepEqual(parseHash('#/graphs/dev-flow@1.3.0'), { view: 'graphs', id: 'dev-flow@1.3.0' }, '图库深链：直达指定图预览');
  assert.deepEqual(parseHash(`#/graphs/${encodeURIComponent('a b@2.0')}`), { view: 'graphs', id: 'a b@2.0' }, '图库深链解码');
  assert.deepEqual(parseHash('#/p/demo/r/abc123'), { view: 'run', slug: 'demo', runId: 'abc123' });
  assert.deepEqual(parseHash('#/p/demo/r/abc123/n/requirement-1'), {
    view: 'session', slug: 'demo', runId: 'abc123', inst: 'requirement-1',
  });
  assert.deepEqual(parseHash('#/p/demo/r/abc123/n/%E8%8A%82%E7%82%B9'), {
    view: 'session', slug: 'demo', runId: 'abc123', inst: '节点',
  }, 'inst 解码');
  assert.deepEqual(parseHash('#/xyz'), { view: 'dashboard' }, '未知 hash 回退工作台');
  assert.deepEqual(parseHash('#/p/demo/r/'), { view: 'dashboard' }, '残缺 run 路由走统一回退');
  assert.deepEqual(parseHash('#/p/%E6%BC%94%E7%A4%BA/r/x'), { view: 'run', slug: '演示', runId: 'x' }, 'slug 解码');
  // 旧页面式路由（#/p/:slug 项目页）随三视图壳退役，统一回退工作台
  assert.deepEqual(parseHash('#/p/demo'), { view: 'dashboard' });
});

test('web-ui partitionRuns：工作台三分组（门禁优先/未终态进行/终态最近，各自时间倒序）', () => {
  const mk = (slug: string, run: string, status: string, awaitingGate: boolean, updatedAt?: number) => ({
    slug,
    runs: [{ run, graph: 'g', status, done: 1, total: 2, awaitingGate, reopenable: false, orphans: 0, task: `任务 ${run}`, ...(updatedAt !== undefined ? { updatedAt } : {}) }],
  });
  const { gate, running, recent } = partitionRuns([
    mk('a', 'r-gate', 'running', true, 100),
    mk('b', 'r-run', 'running', false, 200),
    mk('c', 'r-fail', 'failed', false, 300),
    mk('c', 'r-ok', 'delivered', false, 400),
    mk('d', 'r-abort', 'aborted', false, 500),
    mk('e', 'r-unknown', 'thinking', false, 600),
  ]);
  assert.deepEqual(gate.map((x) => x.run.run), ['r-gate'], 'awaitingGate 归等待确认（即使还在 running 态）');
  assert.deepEqual(running.map((x) => x.run.run), ['r-unknown', 'r-run'], '非终态未知相位归进行中（时间倒序）');
  assert.deepEqual(recent.map((x) => x.run.run), ['r-abort', 'r-ok', 'r-fail'], '终态归最近（时间倒序；新失败天然靠前）');
  assert.equal(gate[0]!.slug, 'a', '分组携带 slug（动作面按 slug+run 定位）');
  // 空输入
  assert.deepEqual(partitionRuns([]), { gate: [], running: [], recent: [] });
});

test('web-ui sortProjectsByActivity：项目按最近事件时间倒序（侧栏活跃优先）', () => {
  const sorted = sortProjectsByActivity([
    { slug: 'old', runs: [{ updatedAt: 100 }, { updatedAt: 200 }] },
    { slug: 'fresh', runs: [{ updatedAt: 900 }] },
    { slug: 'empty', runs: [] },
  ]);
  assert.deepEqual(sorted.map((p) => p.slug), ['fresh', 'old', 'empty'], '无 run 项目垫底');
});

test('web-ui escapeHtml：五实体转义（XSS 基础防护）', () => {
  assert.equal(escapeHtml('<img onerror="a">&\''), '&lt;img onerror=&quot;a&quot;&gt;&amp;&#39;');
  assert.equal(escapeHtml('plain'), 'plain');
});

test('web-ui splitUsage/fmtDuration/failureKindLabel：呈现层纯函数（UX 文案结构化）', () => {
  // fmtTokens 产物反解：总量 + 非零分项（零值不呈现）
  const u = splitUsage('3225.5k tok（in 89.8k / out 131.4k / cacheR 3004.3k / cacheW 0）');
  assert.equal(u.total, '3225.5k');
  assert.deepEqual(
    u.parts.map((p) => `${p.label} ${p.value}`),
    ['输入 89.8k', '输出 131.4k', '缓存读 3004.3k'],
    '零值分项（cacheW 0）不呈现',
  );
  const big = splitUsage('3.2M tok（in 89.8k / out 131.4k / cacheR 3.0M / cacheW 0）');
  assert.equal(big.total, '3.2M', '数量级升 M 后总量后缀同样反解');
  assert.deepEqual(
    big.parts.map((p) => `${p.label} ${p.value}`),
    ['输入 89.8k', '输出 131.4k', '缓存读 3.0M'],
    'M 后缀分项识别 + 零值分项不呈现',
  );
  const zero = splitUsage('0 tok（in 0 / out 0 / cacheR 0 / cacheW 0）');
  assert.equal(zero.total, '0');
  assert.equal(zero.parts.length, 0, '全零 → 无分项');
  assert.equal(splitUsage('乱入字符串').parts.length, 0, '不识别格式原样退回 total，不抛');
  const plain = splitUsage('7.9k tok（in 1.2k / out 340 / cacheR 5.6k / cacheW 780）');
  assert.equal(plain.total, '7.9k', 'ADR-017 修订一口径串：总量照常反解');
  assert.deepEqual(
    plain.parts.map((p) => `${p.label} ${p.value}`),
    ['输入 1.2k', '输出 340', '缓存读 5.6k', '缓存写 780'],
    '缓存读分项原样呈现，不带折算标注',
  );

  assert.equal(fmtDuration(45), '45s');
  assert.equal(fmtDuration(911), '15m11s');
  assert.equal(fmtDuration(120), '2m', '整分不呈现零秒');
  assert.equal(fmtDuration(3900), '1h5m');

  assert.equal(failureKindLabel('budget-exhausted'), '节点用量达到上限（budget-exhausted）', '中文标签 + 枚举并列（可互查）');
  assert.equal(failureKindLabel('timeout'), '超过时限（timeout）');
  assert.equal(failureKindLabel('未知种类'), '未知种类', '枚举外原样透传');
});

test('web-ui hrefGraphsId：图库深链生成（run 页图不可回读跳转用）', () => {
  assert.equal(hrefGraphsId('dev-flow@1.3.0'), '#/graphs/dev-flow%401.3.0');
});

test('web-ui truncate / phaseClass', () => {
  assert.equal(truncate('abcdef', 3), 'abc…');
  assert.equal(truncate('ab', 3), 'ab');
  assert.equal(phaseClass('delivered'), 'b-green');
  assert.equal(phaseClass('succeeded'), 'b-green');
  assert.equal(phaseClass('failed'), 'b-red');
  assert.equal(phaseClass('running'), 'b-amber');
  assert.equal(phaseClass('ready'), 'b-blue');
  assert.equal(phaseClass('orphan'), '', 'orphan 中性（与 run 级 stopped 同语言）');
  assert.equal(phaseClass('stopped'), '');
  assert.equal(phaseClass('stopped-unknown'), '');
  assert.equal(phaseClass('cancelled'), '');
});

test('web-ui taskExcerpt：构图任务文本 → 用户消息行（列表/标题共用摘要语义）', () => {
  const task = [
    '（构图会话第 2 轮。工作目录即当前目录……）',
    '当前图（.dsh-outputs/graph.yml，维持现状即不动它）：',
    'graph: single@1.0.0',
    '上轮静态验证：通过（图 id single@1.0.0）',
    '用户消息：把图改成三个节点：注册、登录、忘记密码',
  ].join('\n');
  assert.equal(taskExcerpt(task), '把图改成三个节点：注册、登录、忘记密码', '取末行「用户消息：」标记');
  assert.equal(taskExcerpt(`第 1 轮\n用户消息：做个登录功能图\n（后续行）`), '做个登录功能图');
  assert.equal(taskExcerpt('无标记文本首行\n第二行'), '无标记文本首行', '无标记退回首行');
  assert.equal(taskExcerpt(''), '', '空文本空摘要');
  assert.equal(taskExcerpt('x'.repeat(80)), `${'x'.repeat(40)}…`, '超长截断');
});

test('web-ui 相对时间分桶 + 会话行状态点（dsh web 词表映射）', () => {
  const now = 1_000_000_000_000;
  assert.equal(relativeTimeLabel(now - 30_000, now), '刚刚');
  assert.equal(relativeTimeLabel(now - 5 * 60_000, now), '5分钟');
  assert.equal(relativeTimeLabel(now - 3 * 3_600_000, now), '3小时');
  assert.equal(relativeTimeLabel(now - 2 * 86_400_000, now), '2天');
  assert.equal(relativeTimeLabel(now - 40 * 86_400_000, now), '1个月');
  assert.equal(relativeTimeLabel(now - 400 * 86_400_000, now), '1年');
  assert.equal(dotClass('running', false), 'dot-run');
  assert.equal(dotClass('interrupted', false), 'dot-run');
  assert.equal(dotClass('running', true), 'dot-gate', '门禁优先于运行态');
  assert.equal(dotClass('delivered', false), 'dot-ok');
  assert.equal(dotClass('failed', false), 'dot-fail');
  assert.equal(dotClass('aborted', false), 'dot-fail');
  assert.equal(dotClass('stopped', false), '', 'stopped 中性灰无脉冲');
  assert.equal(dotClass('stopped-unknown', false), '', 'stopped-unknown 同 stopped 视觉（词自述区分）');
  assert.equal(dotClass('cancelled', false), '');
});

test('web-ui debounce：窗口内合并为一次触发', async () => {
  let n = 0;
  const bump = debounce(() => {
    n += 1;
  }, 50);
  bump();
  await sleep(10);
  bump();
  await sleep(10);
  bump();
  assert.equal(n, 0, '防抖窗口内不触发');
  await sleep(80);
  assert.equal(n, 1, '窗口关闭后恰好一次');
  bump();
  await sleep(80);
  assert.equal(n, 2, '再次调用正常触发');
});

test('web-ui 会话记录收敛：工具调用与无正文回合折叠，正文对话保序', () => {
  const rows: ChatRow[] = [
    { kind: 'user', time: 1, text: '任务' },
    { kind: 'assistant', time: 2, text: '', reasoning: '纯思考回合', usage: { input: 1 } },
    { kind: 'tool', time: 3, name: 'bash', callId: 'c1', argsPreview: '{}', hasResult: true },
    { kind: 'assistant', time: 4, text: '查到了', reasoning: '思路', usage: { input: 2 } },
    { kind: 'tool', time: 5, name: 'edit', callId: 'c2', argsPreview: '{}', hasResult: true, isError: true },
    { kind: 'tool', time: 6, name: 'read', callId: 'c3', argsPreview: '{}', hasResult: false },
    { kind: 'assistant', time: 7, text: '完工' },
  ];
  const out = convergeRows(rows);
  assert.deepEqual(out.map((r) => r.kind), ['user', 'assistant', 'assistant']);
  assert.deepEqual(out.map((r) => r.text), ['任务', '查到了', '完工']);
});

test('web-ui 会话记录收敛：节点自报错误行恒保留（死因原文不是过程噪音）', () => {
  const rows: ChatRow[] = [
    { kind: 'user', time: 1, text: '任务' },
    { kind: 'assistant', time: 2, text: '', reasoning: '纯思考回合' },
    { kind: 'tool', time: 3, name: 'bash', callId: 'c1', argsPreview: '{}', hasResult: true },
    { kind: 'error', time: 4, text: '401: 令牌已过期或验证不正确', code: 'AUTH' },
  ];
  const out = convergeRows(rows);
  assert.deepEqual(out.map((r) => r.kind), ['user', 'error']);
  assert.equal((out[1] as Extract<ChatRow, { kind: 'error' }>).code, 'AUTH');
});

test('web-ui graph 聚合（M24）：verdict 角标取节点最新 attempt——中间红不冒充终态红（D-14）', () => {
  const insts = [
    { inst: 'testing-1', node: 'testing', attempt: 1, phase: 'succeeded' },
    { inst: 'testing-2', node: 'testing', attempt: 2, phase: 'succeeded' },
  ] as RunDetail['insts'];
  const mk = (inst: string, verdict: 'green' | 'red'): RunDetail['verdicts'][number] => ({
    inst, node: 'testing', verdict, path: `${inst}/test-report.json`, summary: null,
  });
  // red-first 修复环终态：testing#1 red 已被路由消费 → 终轮 green，角标必须 green（红灯语义 = 现在别合入）
  const fixed = aggregateInsts(insts, [mk('testing-1', 'red'), mk('testing-2', 'green')]);
  assert.equal(fixed.get('testing')!.verdict, 'green');
  // 终轮 red → 红；非载体节点（无 verdict）→ 缺省
  const red = aggregateInsts(insts, [mk('testing-1', 'red'), mk('testing-2', 'red')]);
  assert.equal(red.get('testing')!.verdict, 'red');
  const none = aggregateInsts([{ inst: 'x-1', node: 'x', attempt: 1, phase: 'succeeded' }] as RunDetail['insts'], []);
  assert.equal(none.get('x')!.verdict, undefined);
});

test('web-ui graph SVG（M24）：verdict 角标实心圆渲染，red 不动相位色', () => {
  const doc = mkDoc(['dev', 'ux'], [{ from: 'dev', to: 'ux' }]);
  const overlay = new Map([
    ['dev', { tracks: 1, attempt: 1, phase: 'succeeded', verdict: 'green' as const }],
    ['ux', { tracks: 1, attempt: 1, phase: 'succeeded', verdict: 'red' as const }],
  ]);
  const svg = graphSVG(doc, overlay, { gates: [], routes: [] });
  assert.ok(svg.includes('gv gv-green'), 'green 角标');
  assert.ok(svg.includes('gv gv-red'), 'red 角标');
  assert.ok(!svg.includes('gn-fail'), 'red 是路由事实，不触发失败相位色');
});

test('web-ui 节点契约读面：specOf 命中 / 版本不符 / 未命中（诚实降级判据）', () => {
  const presets = [
    {
      id: 'coder',
      version: '2.1.0',
      consumes: ['spec', 'arch'],
      produces: ['patch'],
      outputs: {
        patch: { channel: 'git' as const },
        'test-report': { channel: 'file' as const, path: '.dsh-outputs/test-report.json' },
      },
      completion: '按规格实现变更',
      evidence: { patch: { requires: 'test-report' } },
      budget: { wall_clock_s: 1800, max_attempts: 2, max_tokens: 1_200_000 },
    },
  ];
  const decl = {
    preset: { id: 'coder', range: '2.x', raw: 'coder@2.x' },
    consumes: ['spec'],
    produces: ['patch'],
  };
  const hit = specOf(decl, presets);
  assert.equal(hit.spec?.version, '2.1.0');
  assert.equal(hit.rangeMiss, false);
  // 注册表有该 id 但版本不在引用范围 → rangeMiss（一 id 一版本注册表，诚实标注）
  const stale = specOf({ ...decl, preset: { id: 'coder', range: '1.x', raw: 'coder@1.x' } }, presets);
  assert.equal(stale.spec?.version, '2.1.0');
  assert.equal(stale.rangeMiss, true);
  const absent = specOf({ ...decl, preset: { id: 'ghost', range: null, raw: 'ghost' } }, presets);
  assert.equal(absent.spec, null);
  assert.equal(absent.rangeMiss, false);
});

test('web-ui 节点契约读面：outputLine 双信道人话 / fmtTokenCap', () => {
  assert.equal(
    outputLine('test-report', { channel: 'file', path: '.dsh-outputs/test-report.json' }),
    'test-report = 文件 .dsh-outputs/test-report.json（file 信道）',
  );
  assert.ok(outputLine('patch', { channel: 'git' }).includes('git 信道'), 'git 信道指向分支提交');
  assert.equal(fmtTokenCap(1_200_000), '1.2M');
  assert.equal(fmtTokenCap(600_000), '600k');
  assert.equal(fmtTokenCap(800), '800');
});

test('web-ui 节点契约读面：presetDescLine 人话行合成与诚实缺席', () => {
  assert.equal(presetDescLine({ name: '架构师', description: '读规格产出冻结接口与工作包分解' }), '架构师：读规格产出冻结接口与工作包分解');
  assert.equal(presetDescLine({ name: '架构师', description: undefined }), '架构师', '只有名 = 单段不成对');
  assert.equal(presetDescLine({ name: undefined, description: '读规格产出冻结接口' }), '读规格产出冻结接口', '只有描述 = 原样');
  assert.equal(presetDescLine({ name: '', description: '' }), null, '空串字段 = 缺席');
  assert.equal(presetDescLine({ name: undefined, description: undefined }), null, '元数据全缺 = 缺席不造假');
  assert.equal(presetDescLine(null), null, 'spec 未命中 = 缺席');
});

test('web-ui 项目归档偏好：parseArchivedList 容错（坏 JSON/非数组/非字符串成员丢弃）', () => {
  assert.deepEqual(parseArchivedList(null), []);
  assert.deepEqual(parseArchivedList('["bkit","logkit"]'), ['bkit', 'logkit']);
  assert.deepEqual(parseArchivedList('["bkit",1,null,{},"logkit"]'), ['bkit', 'logkit'], '非字符串成员丢弃');
  assert.deepEqual(parseArchivedList('not-json'), []);
  assert.deepEqual(parseArchivedList('{"a":1}'), [], '非数组 = 空');
});

test('web-ui 项目归档偏好：filterVisible 过滤已归档项目（空集原样返回）', () => {
  const items = [{ slug: 'a', runs: [] }, { slug: 'b', runs: [] }, { slug: 'c', runs: [] }];
  assert.deepEqual(filterVisible(items, new Set(['b'])).map((p) => p.slug), ['a', 'c']);
  assert.equal(filterVisible(items, new Set()).length, 3, '无归档 = 原样');
  assert.deepEqual(filterVisible([], new Set(['x'])), []);
});

test('web-ui 任务归档偏好：runArchiveKey 带 slug 前缀（跨项目同名 run 不互串）', () => {
  assert.equal(runArchiveKey('bkit', 'r1'), 'bkit|r1');
  assert.notEqual(runArchiveKey('a', 'r1'), runArchiveKey('b', 'r1'));
});

test('web-ui 任务归档偏好：parseArchivedRunKeys 容错（坏 JSON/非数组/非字符串成员丢弃）', () => {
  assert.deepEqual(parseArchivedRunKeys(null), []);
  assert.deepEqual(parseArchivedRunKeys('["bkit|r1","bkit|r2"]'), ['bkit|r1', 'bkit|r2']);
  assert.deepEqual(parseArchivedRunKeys('["a|r",1,null,{},"b|r"]'), ['a|r', 'b|r'], '非字符串成员丢弃');
  assert.deepEqual(parseArchivedRunKeys('not-json'), []);
  assert.deepEqual(parseArchivedRunKeys('{"a":1}'), [], '非数组 = 空');
});

test('web-ui 任务归档偏好：filterArchivedRuns 只按本项目的归档键过滤', () => {
  const runs = [{ run: 'r1' }, { run: 'r2' }, { run: 'r3' }];
  assert.deepEqual(filterArchivedRuns('a', runs, new Set(['a|r2'])).map((r) => r.run), ['r1', 'r3']);
  assert.equal(filterArchivedRuns('a', runs, new Set()).length, 3, '无归档 = 原样');
  assert.deepEqual(filterArchivedRuns('a', runs, new Set(['b|r1'])).map((r) => r.run), ['r1', 'r2', 'r3'], '他项目归档键不影响');
  assert.deepEqual(filterArchivedRuns('a', [], new Set(['a|r1'])), []);
});

test('web-ui 任务列表渐进披露：pageSlice 每批 pageSize 条，revealed 每加一多放一批', () => {
  const items = Array.from({ length: 20 }, (_, i) => `r${i}`);
  assert.deepEqual(pageSlice(items, 8, 0), { shown: items.slice(0, 8), hidden: 12 }, '首屏 8 条，剩 12');
  assert.deepEqual(pageSlice(items, 8, 1), { shown: items.slice(0, 16), hidden: 4 }, '点一次「显示更多」再放 8 条');
  assert.deepEqual(pageSlice(items, 8, 2), { shown: items, hidden: 0 }, '超长则全放，剩余归零');
  assert.deepEqual(pageSlice(items, 8, 99), { shown: items, hidden: 0 }, '再点多也封顶在总数');
  assert.deepEqual(pageSlice(items, 8, -1), { shown: items.slice(0, 8), hidden: 12 }, '非法次数按 0 批算');
  assert.deepEqual(pageSlice([], 8, 0), { shown: [], hidden: 0 }, '空列表');
  assert.deepEqual(paginateRuns(items, 0), { shown: items.slice(0, RUN_PAGE_SIZE), hidden: 20 - RUN_PAGE_SIZE }, 'paginateRuns = pageSize 8 封装');
  assert.equal(RUN_PAGE_SIZE, 8, '任务列表每批条数 = 8（任务文本约定）');
});

test('web-ui 图库归档偏好：filterVisibleGraphs 过滤已归档图（空集原样返回）', () => {
  const items = [{ id: 'a', nodes: 2, source: 'registered' }, { id: 'b', nodes: 3, source: 'registered' }, { id: 'c', nodes: 4, source: 'builtin' }];
  assert.deepEqual(filterVisibleGraphs(items, new Set(['b'])).map((g) => g.id), ['a', 'c']);
  assert.equal(filterVisibleGraphs(items, new Set()).length, 3, '无归档 = 原样');
  assert.deepEqual(filterVisibleGraphs([], new Set(['x'])), []);
});

test('web-ui 图库归档偏好：存储键/事件与项目归档互不冲突（同先例独立持久化）', () => {
  assert.equal(GRAPH_ARCHIVE_STORAGE_KEY, 'dsh-orchestra:archivedGraphs');
  assert.equal(GRAPH_ARCHIVE_CHANGED_EVENT, 'dsh-orchestra:archived-graphs-changed');
  assert.notEqual(GRAPH_ARCHIVE_STORAGE_KEY, ARCHIVE_STORAGE_KEY, '图/项目归档各存各键，互不覆盖');
});

test('web-ui 发起表单草稿：parseLaunchDraft 往返 + 容错（坏 JSON/非对象/字段非字符串整份弃用）', () => {
  const draft = { task: '交付一个图', slug: 'bkit', graph: 'single@*', base: 'main', budget: '800000', runtime: 'dsh' };
  assert.deepEqual(parseLaunchDraft(JSON.stringify({ ...draft, jobs: '8' })), draft, '旧草稿只丢弃并发设置');
  assert.deepEqual(parseLaunchDraft(JSON.stringify(draft)), draft, '合法草稿原样往返');
  assert.deepEqual(parseLaunchDraft(JSON.stringify({ ...draft, extra: 'x' })), draft, '未知字段丢弃');
  // 运行时（ADR-032）：旧草稿无此字段 = dsh；codex 往返；未知值整份弃用（不静默回落）
  const { runtime: _omit, ...legacy } = draft;
  assert.deepEqual(parseLaunchDraft(JSON.stringify(legacy)), draft, '旧草稿（无 runtime）= dsh');
  assert.deepEqual(parseLaunchDraft(JSON.stringify({ ...draft, runtime: 'codex' })), { ...draft, runtime: 'codex' });
  assert.equal(parseLaunchDraft(JSON.stringify({ ...draft, runtime: 'claude' })), null, '未知运行时 = 整份弃用');
  assert.equal(parseLaunchDraft(JSON.stringify({ ...draft, runtime: 7 })), null, '非字符串运行时 = 整份弃用');
  assert.deepEqual(parseLaunchDraft(JSON.stringify({ ...draft, budget: '' })), { ...draft, budget: '' }, '空串字段原样保留（= 该项未填）');
  assert.equal(parseLaunchDraft(null), null);
  assert.equal(parseLaunchDraft('not-json'), null, '坏 JSON = 无草稿');
  assert.equal(parseLaunchDraft('42'), null, '非对象 = 无草稿');
  assert.equal(parseLaunchDraft('"task"'), null, '字符串根 = 无草稿');
  assert.equal(parseLaunchDraft('{"task":1}'), null, '字段非字符串整份弃用（草稿由 saveLaunchDraft 原子写，残缺 = 被篡改/异构，不部分回收）');
  assert.equal(parseLaunchDraft('{}'), null, '缺字段 = 无草稿');
});

test('web-ui 预检文案（ADR-032）：Codex 运行时缺席给安装命令；登录未确认提示 codex login；studio 不涉及运行时', () => {
  const missing = launchGuide({ runtime: 'codex', block: { kind: 'runtime-missing', runtime: 'codex' }, warnings: [] })!;
  assert.match(missing.title, /Codex 命令行工具/);
  const json = JSON.stringify(missing);
  assert.match(json, /npm install -g @openai\/codex/);
  assert.match(json, /切回 dsh/);
  assert.doesNotMatch(json, /@deepseek-ai\/dsh/, '运行时缺席不误导去装 dsh');
  // 登录未确认：不阻断，只给 codex login
  const auth = launchGuide({ runtime: 'codex', warnings: ['codex-auth-unconfirmed'] })!;
  assert.match(auth.title, /Codex 登录状态/);
  assert.match(JSON.stringify(auth), /codex login/);
  assert.doesNotMatch(JSON.stringify(auth), /dsh web|credentials/, 'codex 不引导去 dsh 的模型设置');
  // 与旧版权限告警并存时也不展示权限文案：只保留登录提示
  const both = launchGuide({ runtime: 'codex', warnings: ['windows-full-access', 'codex-auth-unconfirmed'] })!;
  const bothJson = JSON.stringify(both);
  assert.doesNotMatch(bothJson, /全权限|工作区外|danger-full-access/);
  assert.match(bothJson, /codex login/);
  // dsh 预检文案不被 codex 分支污染
  const dshMissing = launchGuide({ runtime: 'dsh', block: { kind: 'dsh-missing' }, warnings: [] })!;
  assert.match(dshMissing.title, /找不到 dsh/);
  // dsh 缺席不劝去装 / 登录 Codex（那是 codex 分支的事）；只点一句「已装 Codex CLI 可切运行时」（Codex-only 用户撞缺省 dsh 的出路）
  assert.doesNotMatch(JSON.stringify(dshMissing), /@openai\/codex|codex login|Codex 命令行工具/);
  assert.match(JSON.stringify(dshMissing), /切到 Codex/);
});

test('web-ui 图配置面板（ADR-016 修订二）：effectiveModel 覆盖（复合）> 节点默认型号；shortModel 缩写', () => {
  const decl = { preset: { id: 'ux-eval', range: '1.x', raw: 'ux-eval@1.x' }, consumes: [], produces: ['shot'] };
  const spec = { id: 'ux-eval', version: '1.1.0', consumes: [], produces: ['shot'], outputs: {}, completion: 'c', evidence: {}, budget: { wall_clock_s: 100 }, model: 'deepseek-v4-flash-vision-exp' } as unknown as import('../src/web/ui/api.ts').PresetSpecView;
  assert.equal(effectiveModel(decl, spec, undefined), 'deepseek-v4-flash-vision-exp', '无覆盖 = 节点默认型号（基线 id）');
  assert.equal(effectiveModel(decl, spec, { model: 'zai-coding-cn/glm-4.7' }), 'zai-coding-cn/glm-4.7', '覆盖（复合）替换声明值');
  assert.equal(effectiveModel(decl, null, undefined), null, 'spec 未命中 = 全局缺省档');
  assert.equal(effectiveEffort({ effort: 'off' }, { groups: [], reasoningEffort: 'high' }), 'off', '深度覆盖优先');
  assert.equal(effectiveEffort(undefined, { groups: [], reasoningEffort: 'high' }), 'high', '无覆盖 = 全局基线');
  assert.equal(effectiveEffort(undefined, { groups: [] }), null, '无基线 = dsh 缺省（high）');
  assert.equal(shortModel('zai-coding-cn/glm-4.7'), 'glm-4.7', 'chip 缩写剥 provider');
  assert.equal(shortModel('deepseek-official/deepseek-v4-pro'), 'pro', 'chip 缩写再剥 deepseek-v4-');
  assert.equal(shortModel('glm-4.7'), 'glm-4.7', '裸 id 原样');
});

test('web-ui 图配置面板（ADR-016 修订四）：visionOverrideWarning——needs-vision 节点选无声明型号即警示', () => {
  const spec = {
    id: 'ux-eval', version: '1.1.0', consumes: [], produces: ['shot'], outputs: {}, completion: 'c', evidence: {},
    budget: { wall_clock_s: 100 }, model: 'deepseek-v4-flash-vision-exp', modelRequires: ['vision'],
  } as unknown as import('../src/web/ui/api.ts').PresetSpecView;
  const plain = {
    id: 'coder', version: '1.0.0', consumes: [], produces: ['patch'], outputs: {}, completion: 'c', evidence: {},
    budget: { wall_clock_s: 100 },
  } as unknown as import('../src/web/ui/api.ts').PresetSpecView;
  const models = {
    groups: [
      { provider: 'deepseek-official', models: [{ id: 'deepseek-v4-flash', inputModalities: ['text'] }, { id: 'deepseek-v4-flash-vision-exp', inputModalities: ['text', 'image'] }] },
      { provider: 'zai-coding-cn', models: [{ id: 'glm-4.7', inputModalities: ['text'] }] },
    ],
  };
  assert.match(
    String(visionOverrideWarning(spec, { model: 'deepseek-official/deepseek-v4-flash' }, models)),
    /无 image 输入声明——发起将被拒绝/,
    '目录内 text 型号 = 拦截预警',
  );
  assert.equal(visionOverrideWarning(spec, { model: 'deepseek-official/deepseek-v4-flash-vision-exp' }, models), null, 'image 声明型号 = 无警示');
  assert.match(
    String(visionOverrideWarning(spec, { model: 'zai-coding-cn/glm-9-unlisted' }, models)),
    /不在目录内.*请选择该运行时目录中的型号/,
    '显式覆盖必须存在于该运行时目录',
  );
  assert.equal(visionOverrideWarning(spec, undefined, models), null, '未选覆盖 = 无警示（默认路径由 CLI 判定）');
  assert.equal(visionOverrideWarning(plain, { model: 'deepseek-official/deepseek-v4-flash' }, models), null, '无 vision 需求节点 = 自由选择不警示');
  assert.equal(visionOverrideWarning(spec, { model: 'deepseek-official/deepseek-v4-flash' }, null), null, '目录数据缺席 = 不警示（诚实降级）');
});

test('web-ui 图配置面板：launchModelTags = 覆盖生效后的图节点型号标注', () => {
  const doc = mkDoc(['a', 'b'], [{ from: 'a', to: 'b' }]);
  const specs = [
    { id: 'p', version: '1.0.0', consumes: [], produces: ['x'], outputs: {}, completion: 'c', evidence: {}, budget: { wall_clock_s: 100 }, model: 'deepseek-v4-flash-vision-exp' },
  ] as unknown as import('../src/web/ui/api.ts').PresetSpecView[];
  const models = { default: 'deepseek-v4-flash', groups: [{ provider: 'deepseek-official', models: [{ id: 'deepseek-v4-flash' }] }] };
  // 无覆盖：a/b 均 vision-exp（节点默认型号，显示取型号段）；a 覆盖复合 id 后标注随动（剥 provider）
  assert.deepEqual(launchModelTags(doc, specs, models, {}), { a: 'deepseek-v4-flash-vision-exp', b: 'deepseek-v4-flash-vision-exp' });
  assert.deepEqual(
    launchModelTags(doc, specs, models, { a: { model: 'zai-coding-cn/glm-4.7' } }),
    { a: 'glm-4.7', b: 'deepseek-v4-flash-vision-exp' },
  );
  assert.deepEqual(launchModelTags(doc, null, models, {}), {}, '契约清单不可得 = 无标注（面板降级为纯图示）');
  const plain = mkDoc(['a'], []);
  assert.deepEqual(launchModelTags(plain, [] as unknown as import('../src/web/ui/api.ts').PresetSpecView[], models, {}), { a: 'deepseek-v4-flash' }, '未声明节点 = 全局缺省档');
});

test('web-ui run 读面：runNodeModelTags 消费 run_started.node_models——run 会话图示如实呈现发起覆盖', () => {
  const doc = mkDoc(['a', 'b'], [{ from: 'a', to: 'b' }]);
  const specs = [
    { id: 'p', version: '1.0.0', consumes: [], produces: ['x'], outputs: {}, completion: 'c', evidence: {}, budget: { wall_clock_s: 100 }, model: 'deepseek-v4-flash-vision-exp' },
  ] as unknown as import('../src/web/ui/api.ts').PresetSpecView[];
  const models = { default: 'deepseek-v4-flash', groups: [{ provider: 'deepseek-official', models: [{ id: 'deepseek-v4-flash' }] }] };
  // 无覆盖：节点默认型号；a 覆盖 zai 复合 id 后标注随动（显示剥 provider 后的型号段）
  assert.deepEqual(runNodeModelTags(doc, specs, models, undefined), { a: 'deepseek-v4-flash-vision-exp', b: 'deepseek-v4-flash-vision-exp' });
  assert.deepEqual(
    runNodeModelTags(doc, specs, models, { a: 'zai-coding-cn/glm-5.2' }),
    { a: 'glm-5.2', b: 'deepseek-v4-flash-vision-exp' },
  );
});

test('web-ui run 读面：runNodeParamTags 只列非默认的深度/预算/时限（ADR-038）——型号覆盖不重复，走 .gmodel 行', () => {
  const doc = mkDoc(['coding', 'testing'], [{ from: 'coding', to: 'testing' }]);
  assert.deepEqual(runNodeParamTags(doc, undefined), {}, '无参数 = 无标注行');
  assert.deepEqual(runNodeParamTags(doc, { nodeModels: { coding: 'deepseek-official/deepseek-v4-pro' } }), {}, '只有型号覆盖：参数行不重复型号');
  assert.deepEqual(runNodeParamTags(doc, { nodeEfforts: {}, nodeBudgets: {}, nodeTimes: {} }), {}, '空覆盖表 = 无标注行');
  // 写法与发起面板覆盖 chips 同一：深度 x · ≤N · ⏱T（token 千位缩写、时长 20m）
  assert.deepEqual(
    runNodeParamTags(doc, { nodeEfforts: { coding: 'max' }, nodeBudgets: { coding: 60_000 }, nodeTimes: { coding: 1200 } }),
    { coding: '深度 max · ≤60k · ⏱20m' },
  );
  assert.deepEqual(runNodeParamTags(doc, { nodeTimes: { testing: 90 } }), { testing: '⏱1m30s' }, '单项覆盖只列该项');
});

test('web-ui 图配置面板：overrideBodyFields 只带显式项，全跟随 = 零字段', () => {
  assert.deepEqual(overrideBodyFields({}), {});
  assert.deepEqual(overrideBodyFields({ a: {} }), {}, '空覆盖项不产生字段');
  assert.deepEqual(
    overrideBodyFields({
      a: { model: 'zai-coding-cn/glm-4.7' },
      b: { effort: 'off' },
      c: { budget: 600000 },
      e: { time: 3600 },
      d: { model: 'deepseek-official/deepseek-v4-flash', effort: 'max', budget: 1, time: 7200 },
    }),
    {
      nodeModels: { a: 'zai-coding-cn/glm-4.7', d: 'deepseek-official/deepseek-v4-flash' },
      nodeEfforts: { b: 'off', d: 'max' },
      nodeBudgets: { c: 600000, d: 1 },
      nodeTimes: { e: 3600, d: 7200 },
    },
  );
});

test('web-ui 添加项目：slugOfDir 与 CLI init 同规则取末段目录名', () => {
  assert.equal(slugOfDir('/home/u/proj-a'), 'proj-a');
  assert.equal(slugOfDir('/proj-a'), 'proj-a');
  assert.equal(slugOfDir('/a/b/'), 'b', '尾斜杠容错');
  assert.equal(slugOfDir('/'), '');
  assert.equal(slugOfDir(''), '');
});

test('web-ui 添加项目：dupStateOf——已注册同名目录判「已添加」，归档集合命中才带 archived', () => {
  const reg = new Set(['demo', 'bkit']);
  assert.deepEqual(dupStateOf(reg, new Set(), '/w/proj/demo'), { slug: 'demo', archived: false });
  assert.deepEqual(dupStateOf(reg, new Set(['bkit']), '/w/proj/bkit'), { slug: 'bkit', archived: true });
  assert.equal(dupStateOf(reg, new Set(), '/w/proj/other'), null, '未注册 = 非已添加');
  assert.equal(dupStateOf(new Set(), new Set(), '/w/proj/demo'), null, '空注册清单 = 非已添加');
});

test('web-ui 添加项目 URL 形态：dupStateOfSlug——URL 尾段剥 .git 与 CLI slugOfUrl 同规则判「已添加」', () => {
  const reg = new Set(['repo', 'archived-repo']);
  assert.deepEqual(dupStateOfSlug(reg, new Set(), 'repo'), { slug: 'repo', archived: false });
  assert.deepEqual(dupStateOfSlug(reg, new Set(['archived-repo']), 'archived-repo'), { slug: 'archived-repo', archived: true });
  assert.equal(dupStateOfSlug(reg, new Set(), 'other'), null, '未注册 = 非已添加');
  assert.equal(dupStateOfSlug(new Set(), new Set(), 'repo'), null, '空注册清单 = 非已添加');
  // slug 推导与目录形态同一权威（src/slug.ts 单一定义）：.git 尾剥、非法字符清洗
  assert.deepEqual(dupStateOfSlug(reg, new Set(), slugOfUrl('https://github.com/u/repo.git')), { slug: 'repo', archived: false });
});

test('web-ui 添加项目：面包屑在盘符内走「主目录」锚点，主目录外从卷根起链（Windows 另一盘符可回跳）', () => {
  const home = 'C:\\Users\\u';
  // 主目录内：沿用浏览起点锚点（逐级回跳）
  assert.deepEqual(crumbsOf(home, home), [{ name: '主目录', path: home }]);
  assert.deepEqual(crumbsOf('C:\\Users\\u\\work\\proj', home), [
    { name: '主目录', path: home },
    { name: 'work', path: 'C:\\Users\\u\\work' },
    { name: 'proj', path: 'C:\\Users\\u\\work\\proj' },
  ]);
  // 另一盘符：不可点的「此电脑」标签 + 盘符根（可点回卷根）+ 逐级
  assert.deepEqual(crumbsOf('D:\\', home), [
    { name: '此电脑', path: '', nav: false },
    { name: 'D:', path: 'D:\\' },
  ]);
  assert.deepEqual(crumbsOf('D:\\work\\proj', home), [
    { name: '此电脑', path: '', nav: false },
    { name: 'D:', path: 'D:\\' },
    { name: 'work', path: 'D:\\work' },
    { name: 'proj', path: 'D:\\work\\proj' },
  ]);
  // 同盘但主目录外（如 C:\ 根）：不再假装在主目录内
  assert.deepEqual(crumbsOf('C:\\', home), [
    { name: '此电脑', path: '', nav: false },
    { name: 'C:', path: 'C:\\' },
  ]);
  // POSIX：主目录外从 '/' 起链（无「此电脑」词）
  assert.deepEqual(crumbsOf('/tmp/x', '/home/u'), [
    { name: '/', path: '/' },
    { name: 'tmp', path: '/tmp' },
    { name: 'x', path: '/tmp/x' },
  ]);
  // 边界：'C:\Users\u2' 不是主目录内（按分隔符判定，非前缀）
  assert.deepEqual(crumbsOf('C:\\Users\\u2', home), [
    { name: '此电脑', path: '', nav: false },
    { name: 'C:', path: 'C:\\' },
    { name: 'Users', path: 'C:\\Users' },
    { name: 'u2', path: 'C:\\Users\\u2' },
  ]);
  // 不可解析形态（UNC）诚实降级为整串
  assert.deepEqual(crumbsOf('\\\\srv\\share\\w', home), [{ name: '\\\\srv\\share\\w', path: '\\\\srv\\share\\w' }]);
  assert.deepEqual(volumeRootOf('c:/x'), { kind: 'drive', name: 'C:', path: 'C:\\' }, '小写盘符归一');
  assert.equal(volumeRootOf('relative/x'), null);
});

test('web-ui 集成状态行：合入/推送/PR/本地徽章推导（色类语义 + 降级走 title）', () => {
  const mkInteg = (o: {
    present?: boolean;
    mergedIntoBase?: 'yes' | 'no' | 'unknown';
    mergedVia?: 'pr' | 'git' | null;
    pushed?: 'yes' | 'no' | 'diverged' | 'unknown';
    pr?: { number: number; state: 'OPEN' | 'MERGED' | 'CLOSED'; url: string } | null;
    notes?: string[];
    local?: { into: string; target: string; materialized: 'yes' | 'no' | 'unknown'; mergedIntoBranch: 'yes' | 'no' | 'unknown'; notes: string[] } | null;
  }): Integration => ({
    present: o.present ?? true,
    branch: 'run/r1/mainline',
    sha: '0123456789abcdef0123456789abcdef01234567',
    base: 'main',
    origin: {
      mergedIntoBase: o.mergedIntoBase ?? 'no',
      mergedVia: o.mergedVia ?? null,
      pushed: o.pushed ?? 'no',
      pr: o.pr ?? null,
      notes: o.notes ?? [],
    },
    local: o.local ?? null,
  });

  // 初态：全否 + 本地缺席（灰徽章指路，不静默缺席）
  const init = integrationChips(mkInteg({}));
  assert.deepEqual(init.map((c) => c.label), ['未合入 main', '未推送', '本地未知']);
  assert.ok(init.every((c) => c.cls === ''), '否态/未知 = 默认灰');
  assert.ok(init[2]!.title.includes('工作副本'), '本地缺席徽章给指引');

  // 全绿：ancestry 合入 + 已推送·未开 PR + 本地已合入
  const green = integrationChips(mkInteg({
    mergedIntoBase: 'yes',
    mergedVia: 'git',
    pushed: 'yes',
    local: { into: '/w', target: 'main', materialized: 'yes', mergedIntoBranch: 'yes', notes: [] },
  }));
  assert.equal(green[0]!.cls, 'b-green');
  assert.ok(green[0]!.title.includes('ancestry'), '判定来源进 title');
  assert.equal(green[1]!.label, '已推送·未开 PR');
  assert.equal(green[1]!.cls, 'b-blue');
  assert.equal(green[2]!.label, '本地 main 已合入');
  assert.equal(green[2]!.cls, 'b-green');

  // PR 三态：open 蓝 / merged 绿（合入判定改走 PR，squash 盲区覆盖）/ closed 红，均带链接
  const open = integrationChips(mkInteg({ pr: { number: 12, state: 'OPEN', url: 'http://x/pr/12' } }));
  const prOpen = open.find((c) => c.label === 'PR #12 open');
  assert.ok(prOpen !== undefined, 'PR open 徽章在列');
  assert.equal(prOpen!.cls, 'b-blue');
  assert.equal(prOpen!.href, 'http://x/pr/12');
  const prm = integrationChips(mkInteg({
    mergedIntoBase: 'yes',
    mergedVia: 'pr',
    pr: { number: 12, state: 'MERGED', url: 'u' },
  }));
  assert.ok(prm[0]!.title.includes('PR'), '合入判定来源 = PR 进 title');
  assert.equal(prm.find((c) => c.label === 'PR #12 已合并')!.cls, 'b-green');
  const prc = integrationChips(mkInteg({ pr: { number: 5, state: 'CLOSED', url: 'u' } }));
  assert.equal(prc.find((c) => c.label === 'PR #5 已关闭')!.cls, 'b-red');

  // 异常与未知：diverged 琥珀；unknown 灰但 note 进 title
  assert.equal(
    integrationChips(mkInteg({ pushed: 'diverged', notes: ['origin 分支 tip x 与 mainline y 不一致'] })).find((c) => c.label === 'origin 分支不一致')!.cls,
    'b-amber',
  );
  const unk = integrationChips(mkInteg({ mergedIntoBase: 'unknown', pushed: 'unknown', notes: ['源同步失败（合入判定按未知处理）：boom'] }));
  assert.equal(unk[0]!.label, '合入未知');
  assert.ok(unk[0]!.title.includes('源同步失败'));
  assert.equal(unk[1]!.label, '远程未知');

  // 本地三态：仅物化 / 未同步 / 坏副本
  const matOnly = integrationChips(mkInteg({ local: { into: '/w', target: 'main', materialized: 'yes', mergedIntoBranch: 'no', notes: [] } }));
  assert.equal(matOnly[2]!.label, '已取回分支');
  assert.equal(matOnly[2]!.cls, 'b-blue');
  const none = integrationChips(mkInteg({ local: { into: '/w', target: 'main', materialized: 'no', mergedIntoBranch: 'no', notes: [] } }));
  assert.equal(none[2]!.label, '未取回分支');
  const bad = integrationChips(mkInteg({ local: { into: '/w', target: 'main', materialized: 'unknown', mergedIntoBranch: 'unknown', notes: ['/w 不是 git 工作副本——本地视角不可得'] } }));
  assert.equal(bad[2]!.label, '本地未知');
  assert.ok(bad[2]!.title.includes('不是 git 工作副本'));

  // 未交付：零徽章（整行隐藏由调用方负责）
  assert.deepEqual(integrationChips(mkInteg({ present: false })), []);
});

test('web-ui 集成状态行分发（ADR-018）：有 origin 只出远程组；无 origin 只出本地组；未探测全组', () => {
  const mk = (o: {
    mergedIntoBase?: 'yes' | 'no' | 'unknown';
    mergedVia?: 'pr' | 'git' | null;
    pushed?: 'yes' | 'no' | 'diverged' | 'unknown';
    pr?: { number: number; state: 'OPEN' | 'MERGED' | 'CLOSED'; url: string } | null;
    local?: { into: string; target: string; materialized: 'yes' | 'no' | 'unknown'; mergedIntoBranch: 'yes' | 'no' | 'unknown'; notes: string[] } | null;
  }): Integration => ({
    present: true,
    branch: 'run/r1/mainline',
    sha: '0123456789abcdef0123456789abcdef01234567',
    base: 'main',
    origin: {
      mergedIntoBase: o.mergedIntoBase ?? 'no',
      mergedVia: o.mergedVia ?? null,
      pushed: o.pushed ?? 'no',
      pr: o.pr ?? null,
      notes: [],
    },
    local: o.local ?? null,
  });

  // 用户实例形态：origin 已合入 + PR 已合并 + 本地未知——有 origin 形态下本地徽章不再混入
  const prForm = integrationChips(
    mk({ mergedIntoBase: 'yes', mergedVia: 'pr', pr: { number: 40, state: 'MERGED', url: 'u' }, local: null }),
    true,
  );
  assert.deepEqual(prForm.map((c) => c.label), ['已合入 main', 'PR #40 已合并'], '远程只显示远程的');
  // 未探测（into 路径未知）：全组照旧——远程组恒可得，本地未知是指路徽章
  const unknown = integrationChips(
    mk({ mergedIntoBase: 'yes', mergedVia: 'pr', pr: { number: 40, state: 'MERGED', url: 'u' }, local: null }),
    null,
  );
  assert.deepEqual(unknown.map((c) => c.label), ['已合入 main', 'PR #40 已合并', '本地未知']);
  // 无 origin 纯本地形态：只出本地组（origin/PR 概念不适用）
  const localForm = integrationChips(
    mk({ pushed: 'no', local: { into: '/w', target: 'main', materialized: 'yes', mergedIntoBranch: 'yes', notes: [] } }),
    false,
  );
  assert.deepEqual(localForm.map((c) => c.label), ['本地 main 已合入'], '本地只显示本地的');
  const localMat = integrationChips(
    mk({ pushed: 'no', local: { into: '/w', target: 'main', materialized: 'yes', mergedIntoBranch: 'no', notes: [] } }),
    false,
  );
  assert.deepEqual(localMat.map((c) => c.label), ['已取回分支']);
});

test('web-ui 交付出口文案（ADR-018 分流）：有 origin = 短标签「检出测试分支」；无 origin/未探测 = 现状文案', () => {
  // 有 origin：merge 钮短标签，动作恒定（检出 run 分支并合入 main，无可选项），详情走悬停与反馈条
  const testing = exitLabels(true);
  assert.equal(testing.label.merge, '检出测试分支');
  assert.equal(testing.pending.merge, '检出中…');
  assert.equal(testing.label.fetch, '只取分支到本地');
  assert.equal(testing.label.pr, '推送并开 PR');
  assert.equal(testing.pending.pr, '推送开 PR 中…');
  // 无 origin 时始终写明合并目标
  const local = exitLabels(false);
  assert.deepEqual(local.label, { fetch: '只取分支到本地', merge: '合并进 main', pr: '推送并开 PR' });
  assert.deepEqual(local.pending, { fetch: '取回中…', merge: '合并中…', pr: '推送开 PR 中…' });
  // 未探测（null）：按无 origin 形态呈现（探测失败同此降级）
  assert.deepEqual(exitLabels(null), local, '未探测/探测失败 = 纯本地形态');
});

test('web-ui 发起分支：默认项唯一，草稿只能恢复到本项目的已有分支，缺省不借用列表首项', () => {
  assert.equal(DEFAULT_BASE, 'main', 'ADR-015 的缺省起点与 CLI 一致');
  const refs = ['stable', DEFAULT_BASE, 'topic/one'];
  for (const saved of [null, DEFAULT_BASE, 'gone', 'topic/one']) {
    const choices = branchChoices(refs, saved);
    assert.equal(choices.missing, false);
    assert.ok(!choices.options.includes(DEFAULT_BASE));
    assert.equal(choices.selected, saved === 'topic/one' ? saved : '');
  }
  assert.deepEqual(branchChoices(['stable'], null), { missing: true, options: ['stable'], selected: '' });
  assert.equal(branchChoices(['stable'], 'stable').selected, 'stable');
  assert.ok(branchChoices([], null).missing);
});

test('web-ui 交付动作：URL 源直接开 PR，探测中不猜合并方向，已完成的动作不重复引导', () => {
  const data: Integration = {
    present: true, branch: 'feature', base: 'main', sha: null,
    origin: { mergedIntoBase: 'no', mergedVia: null, pushed: 'unknown', pr: null, notes: [] },
    local: { target: 'stable', into: '/src', materialized: 'yes', mergedIntoBranch: 'yes', notes: [] },
  };
  for (const hasOrigin of [true, false, null]) assert.equal(deliveryAction(true, hasOrigin, null, 'main'), 'pr');
  assert.equal(deliveryAction(false, null, null, 'main'), 'choose');
  assert.equal(deliveryAction(false, false, data, 'main'), 'merge');
  assert.equal(deliveryAction(false, false, data, 'stable'), 'done');
  assert.ok(exitLabels(false, 'stable').label.merge.includes('stable'));
  assert.ok(!exitLabels(true, 'stable').label.merge.includes('stable'));
  assert.equal(deliveryAction(false, true, data, 'main'), 'pr');
  for (const state of ['OPEN', 'MERGED', 'CLOSED'] as const) {
    data.origin.pr = { number: 1, state, url: 'https://example.org/pr' };
    assert.equal(deliveryAction(false, true, data, 'main'), state === 'CLOSED' ? 'pr' : 'view');
  }
  data.origin.mergedIntoBase = 'yes';
  assert.equal(deliveryAction(true, null, data, 'main'), 'done');
});

const authError = { kind: 'error' as const, time: 4, text: '401: 私有错误内容', code: 'AUTH' };

test('web-ui 未确认创建不催促重复提交；启动失败保留多行诊断，进度不混入提示', () => {
  const rec = { exited: true, code: 1, output: 'progress\nerror: rejected\n- reason' };
  for (const state of [null, { ...rec, exited: false }, { ...rec, code: 0 }]) {
    const result = startupFeedback(state);
    assert.match(result.message, /确认.*避免重复/);
    assert.equal(result.detail, undefined);
  }
  const result = startupFeedback(rec);
  assert.doesNotMatch(result.message, /error|progress|reason/);
  assert.equal(result.detail, 'error: rejected\n- reason');
});

test('web-ui 正常启动不占位；缺命令、版本过旧和缺模板给对应操作，命令不插入外部输入', () => {
  assert.equal(launchGuide({ warnings: [] }), null);
  for (const block of [{ kind: 'dsh-missing' }, { kind: 'version-unsupported', version: '0.1.0' }] as const) {
    const guide = launchGuide({ block, warnings: ['credentials-unconfirmed'] })!;
    assert.match(guide.title, block.kind === 'dsh-missing' ? /找不到 dsh/ : /0\.1\.0.*Zod/);
    assert.ok(guide.steps.some(s => typeof s !== 'string' && s.command === 'npm install -g @deepseek-ai/dsh@0.4.0-rc.2'));
    assert.doesNotMatch(guide.title, /凭据|密钥/);
  }
  // ADR-036：内置模板随包永远在场——随包模板自身坏形 = 安装包问题，指向重装 Lura；不再是「没装模板」
  const shipped = launchGuide({ block: { kind: 'patch-missing', preset: 'node@1.x', bundled: true }, warnings: [] })!;
  assert.match(shipped.title, /node@1\.x/);
  assert.ok(shipped.steps.some(s => typeof s !== 'string' && s.command === 'npm install -g @lihangcz/lura@latest'));
  assert.doesNotMatch(JSON.stringify(shipped.steps), /presets install/);
  // 用户目录里的定制/自定义副本坏形、版本不符：指向模板目录里的副本，不劝重装、不回传外部输入
  for (const check of [
    { block: { kind: 'patch-missing', preset: 'node@1.x', bundled: false }, customPresets: 'custom' },
    { block: { kind: 'patch-missing', preset: 'node@1.x', bundled: false }, customHome: 'private-home' },
    { block: { kind: 'preset-version', preset: 'node@2.x', bundled: true } },
  ] as const) {
    const guide = launchGuide({ ...check, warnings: [] })!;
    assert.doesNotMatch(JSON.stringify(guide.steps), /npm install -g @lihangcz\/lura/);
    assert.doesNotMatch(JSON.stringify(guide.steps), /private-home/);
  }
  const custom = launchGuide({ block: { kind: 'patch-missing', preset: 'node@1.x', bundled: false }, warnings: [], customPresets: 'custom' })!;
  assert.match(JSON.stringify(custom.steps), /--presets/);
  assert.match(JSON.stringify(custom.steps), /presets install --reset-official/);
  assert.match(JSON.stringify(custom.steps), /\.retired/, '定制副本让位可找回');
});

test('web-ui 密钥指引给出登录、环境变量与重启路径，不把凭据文件缺席当成密钥无效', () => {
  const guide = launchGuide({ warnings: ['credentials-unconfirmed'] })!;
  assert.match(guide.title, /环境变量.*可以直接发起/);
  assert.doesNotMatch(guide.title, /认证失败|密钥无效|缺少模型密钥/);
  assert.deepEqual(guide.steps, credentialSteps);
  assert.match(JSON.stringify(credentialSteps), /模型设置.*dsh web.*登录.*密钥.*环境变量.*重启/);
  assert.match(JSON.stringify(launchGuide({ warnings: ['config-elsewhere'] })), /第三方.*doctor --fix/);
  assert.match(JSON.stringify(launchGuide({ warnings: ['legacy-settings'] })), /旧配置.*dsh web/);
  const combined = launchGuide({ warnings: ['legacy-settings', 'config-elsewhere', 'credentials-unconfirmed'] })!;
  assert.match(combined.title, /凭据/);
  assert.match(JSON.stringify(combined.steps), /旧配置.*第三方/);
  assert.deepEqual(combined.steps.filter(s => typeof s !== 'string').map(s => s.command), ['dsh web', 'lura doctor --fix']);
});

test('web-ui 自动规划只概述选择，依据和未选方案原文不混进摘要', () => {
  const id = 't@1.0.0';
  const value = {
    graph: id, form: 'single-node',
    rationale: {
      token成本: '用量原文', tokenCost: '重复内容', 失败面: 'fan-in <b>问题</b>',
      归因难度: '定位原文', 交付充分性: '验收原文',
    },
    rejected: [{ form: 'builtin-graph', why: '第一段' }, { form: 'composed-graph', why: '第二段' }],
  };
  const note = planningNote(value, id, mkDoc(['one'], []))!;
  assert.match(note.summary!, /一个步骤/);
  assert.doesNotMatch(note.summary!, /[@{}]|single|原文|fan-in|简单|成功|失败|节省/);
  assert.deepEqual(note.reasons.map(r => r.text), ['用量原文', 'fan-in <b>问题</b>', '定位原文', '验收原文', '第一段', '第二段']);
  assert.equal(note.reasons[3]!.label, '交付充分性');
  assert.match(note.reasons[4]!.label, /未采用.*内置/);
  assert.match(note.reasons[5]!.label, /未采用.*单独/);
  assert.match(planningNote({ form: 'builtin-graph' }, id)!.summary!, /内置流程/);
  assert.match(planningNote({ form: 'composed-graph' }, id)!.summary!, /单独设计/);
  assert.equal(planningNote(value, id, mkDoc(['one', 'two'], [])), null);
  assert.equal(planningNote(value, id, { ...mkDoc(['one'], []), version: '2.0.0' }), null);
  assert.equal(planningNote(value, 't@2.0.0'), null);
});

test('web-ui 规划拒绝记录：summary 说明不该交付，reason 作为拒绝理由', () => {
  const id = 't@1.0.0';
  const rejected = planningNote({ form: 'rejected', reason: '当前仓库没有验收基线' }, id)!;
  assert.match(rejected.summary!, /不该交付/);
  assert.deepEqual(rejected.reasons, [{ label: '拒绝理由', text: '当前仓库没有验收基线' }]);
  const empty = planningNote({ form: 'rejected', reason: ' ' }, id)!;
  assert.match(empty.summary!, /不该交付/);
  assert.deepEqual(empty.reasons, []);
  assert.equal(planningNote('{"form":"rejected","reason":"x"}', id), null);
});

test('web-ui 规划拒绝出口：原因取决策记录原文、处置取终态 why；记录缺 reason 时从 why 回退，其余形态一律不认', () => {
  const why = '规划拒绝执行：验收条件自相矛盾。任务未进入执行——按理由补全或澄清后重新发起；也可以用显式 --graph 跳过规划。';
  const failed = { status: 'failed', why };
  const base = { adopted: null, terminal: failed };
  assert.deepEqual(planningRejection({ ...base, decision: { form: 'rejected', reason: ' 验收条件自相矛盾 ' } }), {
    reason: '验收条件自相矛盾',
    suggestion: '按理由补全或澄清后重新发起；也可以用显式 --graph 跳过规划。',
  });
  // 记录缺 reason / 空白：原因从终态 why 回退（去前缀、去「任务未进入执行」与处置段）
  const fallback = planningRejection({ ...base, decision: { form: 'rejected', reason: '  ' } })!;
  assert.equal(fallback.reason, '验收条件自相矛盾');
  assert.equal(fallback.suggestion, '按理由补全或澄清后重新发起；也可以用显式 --graph 跳过规划。');
  assert.equal(planningRejection({ ...base, decision: { form: 'rejected' } })!.reason, '验收条件自相矛盾');
  // why 没有处置段：给同一句话的固定处置
  assert.deepEqual(planningRejection({ ...base, terminal: { status: 'failed', why: '规划拒绝执行：缺验收基线' }, decision: { form: 'rejected' } }), {
    reason: '缺验收基线',
    suggestion: '按理由补全或澄清后重新发起；也可以用显式 --graph 跳过规划。',
  });
  // 不是规划拒绝：已采纳、非 failed 终态、记录非对象、记录非 rejected 形态、记录缺席
  assert.equal(planningRejection({ adopted: { graph: 'g@1.0.0', inst: 'c-1', path: 'c-1/graph.yml' }, terminal: failed, decision: { form: 'rejected' } }), null);
  assert.equal(planningRejection({ ...base, terminal: { status: 'delivered', why: '' }, decision: { form: 'rejected' } }), null);
  assert.equal(planningRejection({ ...base, terminal: null, decision: { form: 'rejected' } }), null);
  for (const decision of [null, 'x', [], 1, { form: 'single-node' }, { form: 'unknown' }, { graph: 'g' }]) {
    assert.equal(planningRejection({ ...base, decision }), null);
  }
  // 读侧渲染：拒绝记录没有 graph 字段，按空 graphId 仍能进规划提示（不因 graph 不一致被丢弃）
  const note = planningNote({ form: 'rejected', reason: '验收条件自相矛盾' }, '')!;
  assert.deepEqual(note.reasons, [{ label: '拒绝理由', text: '验收条件自相矛盾' }]);
  assert.match(note.summary!, /不该交付/);
});

test('web-ui 规划维度取文与采纳检查同口径：键名忽略空白，用户面标签当键只在读侧容忍', () => {
  const id = 't@1.0.0';
  const spaced = planningNote({ form: 'single-node', rationale: { 'token 成本': 'a', 'failure Surface': 'b', '归因 难度': 'c', '交付充分性 ': 'd' } }, id)!;
  assert.deepEqual(spaced.reasons.map(r => r.text), ['a', 'b', 'c', 'd']);
  const labelled = planningNote({ form: 'single-node', rationale: { 预计用量: 'a', 可能遇到的问题: 'b', 定位问题的难易程度: 'c', 交付充分性: 'd' } }, id)!;
  assert.deepEqual(labelled.reasons.map(r => r.text), ['a', 'b', 'c', 'd']);
  // 空白别名跳过、按别名次序取第一个非空——与采纳检查同一函数
  assert.equal(planningNote({ form: 'single-node', rationale: { token成本: ' ', tokenCost: 'e' } }, id)!.reasons[0]!.text, 'e');
});

test('web-ui 规划旧字段按维度兼容；缺项不编造，不展示未知结构或序列化原文', () => {
  const id = 't@1.0.0';
  const old = planningNote({ graph: 't', form: 'single',
    rationale: { token成本: ' ', tokenCost: 'a', failureSurface: 'b', attribution: 'c' },
    rejected: [null, {}, { why: ' ' }, { why: {} }],
  }, id)!;
  assert.equal(old.summary, planningNote({ form: 'single-node' }, id)!.summary);
  assert.deepEqual(old.reasons.map(r => r.text), ['a', 'b', 'c']);
  assert.deepEqual(planningNote({ form: 'single' }, id)!.reasons, []);
  const partial = planningNote({ form: 'unknown', rationale: { 归因: '旧记录' } }, id)!;
  assert.equal(partial.summary, undefined);
  assert.equal(partial.reasons[0]!.text, '旧记录');
  for (const d of [null, 1, [], '{"form":"single"}', { graph: id }, { form: 'unknown', rationale: { extra: 'x', 失败面: [] } }]) {
    assert.equal(planningNote(d, id), null);
  }
});

test('web-ui 产出检查：只为唯一匹配的最终失败解释结果，不提示用户操作；旧端点同义', () => {
  const i = { inst: 'edit-2', node: 'edit', attempt: 2, phase: 'failed', failedKind: 'contract',
    branch: 'run/some/edit-2', exit: { code: 0, wallS: 1 }, exitReason: 'completed' };
  const problem = 'outputs.changes: branch ' + i.branch + ' has empty diff vs base ' + 'a'.repeat(40);
  const terminal = { status: 'failed', why: "节点 'edit' 第 2 次尝试失败（产物契约不符 contract）：" + problem + '。重试已耗尽' };
  const prior = { ...i, inst: 'edit-1', attempt: 1 };
  const data = { terminal, verdicts: null, insts: [prior, i] };
  for (const focus of [i, { ...i, contractProblems: [problem] }]) {
    const summary = failureSummary({ ...data, insts: [prior, focus] });
    const text = failureResult(summary);
    assert.match(text, /未检测到.*文件改动/);
    assert.doesNotMatch(text, /请|重试|修改任务|从未|没有修改|diff|branch|outputs|run\/|aaaa|contract/);
    assert.equal(failureHint(summary, authError), '');
    assert.equal(attemptExplanation(focus, summary, false, sessionEvidence([authError])), text);
    assert.equal(attemptExplanation(prior, summary, false, undefined), failureKindLabel('contract', true));
    assert.equal(failureResult(failureSummary({ ...data, insts: [focus, { ...focus, inst: 'parallel' }] })), '');
    assert.equal(failureResult(failureSummary({ ...data, insts: [focus], terminal: { ...terminal, status: 'delivered' } })), '');
  }
  for (const focus of [{ ...i, branch: 'other' }, { ...i, contractProblems: [] }, { ...i, failedKind: 'crash' }]) {
    assert.equal(failureResult(failureSummary({ ...data, insts: [focus] })), '');
  }
  const own = { ...prior, contractProblems: ['outputs.docs: expected file missing at report.md'] };
  assert.match(attemptExplanation(own, failureSummary(data), false, undefined), /未找到.*文件/);
  const checked = { ...i, contractProblems: [problem] };
  assert.match(failureResult(failureSummary({ ...data, insts: [checked], terminal: {
    ...terminal, why: terminal.why.split('：')[0]!,
  } })), /文件改动/);
  for (const why of [terminal.why.replace('：', '：其他错误；'), terminal.why.replace('第 2', '第 3'), terminal.why.replace('aaaa', '???')]) {
    assert.equal(failureResult(failureSummary({ ...data, terminal: { ...terminal, why } })), '');
  }
});

test('web-ui 各次检查就地说明文件、证据或报告问题，不把格式问题说成验证未通过', () => {
  const i = { inst: 'x', node: 'edit', attempt: 1, phase: 'failed', failedKind: 'contract' };
  for (const [problem, expected] of [
    ['outputs.report: expected file missing at private', /未找到.*文件/],
    ['outputs.docs: directory private is empty (multiple output requires at least one file)', /未找到.*文件/],
    ["evidence.check: companion 'proof' expected directory missing at private", /证明文件/],
    ['verdict: private must carry verdict ∈ {green, red}', /无法.*验证报告/],
    ['verdict: private is not parseable JSON with a verdict field', /无法.*验证报告/],
    ['private: unknown', /产出不符合要求/],
  ] as const) {
    const text = attemptExplanation({ ...i, contractProblems: [problem] }, {}, false, undefined);
    assert.match(text, expected);
    assert.doesNotMatch(text, /private|验证未通过|请|重试/);
  }
});

test('web-ui 失败提示只取终态可调整的限制，不展示轮次、原始诊断或残留实例', () => {
  const categories = new Set<string>();
  for (const failedKind of ['crash', 'timeout', 'contract', 'budget-exhausted']) {
    const focus = { inst: 'step-3', node: 'step', attempt: 3, phase: 'failed', failedKind, exitReason: 'blocked' };
    const terminal = { status: 'failed', why: `节点 '${focus.node}' 第 ${focus.attempt} 次尝试失败（分类 ${failedKind}）：exit=1 signal=- refs/heads/x` };
    const insts = [focus, { ...focus, inst: 'old', attempt: 2 }, { ...focus, inst: 'other', node: 'other' },
      { ...focus, inst: 'sibling', phase: 'orphan' }];
    const data = { terminal, insts, verdicts: null };
    const summary = failureSummary(data);
    assert.equal(summary.instance, focus);
    assert.equal(summary.kind, failedKind);
    const hint = failureHint(summary);
    if (failedKind === 'timeout') assert.match(hint, /step.*时限/);
    else if (failedKind === 'budget-exhausted') assert.match(hint, /step.*token 上限/);
    else assert.equal(hint, '');
    assert.doesNotMatch(hint, /exit=|signal=|refs\/heads\/|crash|timeout|contract|budget-exhausted|尝试|实例|报告|未记录/);
    const label = failureKindLabel(failedKind, true);
    assert.match(label, /[一-龥]/);
    categories.add(label);
    const duplicate = { ...focus, inst: 'another', slot: 2 };
    assert.equal(failureSummary({ ...data, insts: [...insts, duplicate] }).instance, undefined);
    for (const t of [null, { ...terminal, status: 'delivered' }, { ...terminal, status: 'aborted' }]) {
      assert.equal(failureHint(failureSummary({ ...data, terminal: t }), authError), '');
    }
  }
  assert.equal(categories.size, 4);
});

test('web-ui 明确的认证失败才提醒，旧会话、并行歧义和退出文本不能冒充认证失败', () => {
  const inst = { inst: 'job-1', node: 'job', attempt: 1, phase: 'failed', failedKind: 'crash', exitReason: 'error' };
  const terminal = { status: 'failed', why: "节点 'job' 第 1 次尝试失败（进程崩溃 crash）：exit=1 signal=-。重试已耗尽" };
  const data = { terminal, insts: [inst], verdicts: null };
  const last = authError;
  const summary = failureSummary(data);
  const hint = failureHint(summary, last);
  assert.match(hint, /认证.*密钥/);
  assert.doesNotMatch(hint, /401|私有|AUTH|exit/);
  for (const row of [undefined, { ...last, code: 'unknown' }, { ...last, code: undefined }]) {
    assert.equal(failureHint(summary, row), '');
  }
  for (const insts of [[], [inst, { ...inst, inst: 'sibling' }], [{ ...inst, exitReason: 'aborted' }],
    [{ ...inst, attempt: 0 }], [{ ...inst, failedKind: 'timeout' }]]) {
    assert.equal(failureHint(failureSummary({ ...data, insts }), last), '');
  }
  assert.equal(exitReasonLabel('completed'), '');
  assert.equal(exitReasonLabel('future-code'), 'future-code');
  assert.equal(new Set(['aborted', 'blocked', 'interrupted', 'max-tokens', 'error'].map(exitReasonLabel)).size, 5);
});

test('web-ui 缺少协议原因也检查唯一终态会话，缺密钥与认证失败分别指引', () => {
  const i = { inst: 'task-2', node: 'task', attempt: 2, phase: 'failed', failedKind: 'crash' };
  const prior = { ...i, attempt: 1, inst: 'task-1' };
  const terminal = { status: 'failed', why: "节点 'task' 第 2 次尝试失败（分类 crash）：exit=2 signal=-。重试已耗尽" };
  const missing = { ...authError, code: 'MISSING_CREDENTIAL', text: '私有路径 401' };
  const evidence = sessionEvidence([missing]);
  for (const focus of [i, { ...i, exit: { code: 2, wallS: 10 } }, { ...i, exitReason: 'error' }]) {
    const summary = failureSummary({ insts: [prior, focus], terminal, verdicts: null });
    assert.equal(summary.instance, focus);
    assert.ok(canCheckAuth(summary));
    const hint = failureHint(summary, evidence.last);
    assert.match(hint, /这次运行缺少模型密钥.*dsh.*配置.*重新发起/);
    assert.doesNotMatch(hint, /登录|认证失败|私有|401|MISSING|crash|exit=|尝试|实例/);
    assert.match(failureHint(summary, authError), /认证失败.*检查/);
    const text = attemptExplanation(focus, summary, false, evidence);
    assert.match(text, /缺少模型密钥/);
    assert.doesNotMatch(text, /请|重新发起|私有|401|MISSING/);
    assert.equal(failureHint(summary, sessionEvidence([missing, { kind: 'assistant', text: 'MISSING_CREDENTIAL', time: 5 }]).last), '');
    assert.equal(failureHint(summary, { ...missing, code: 'unknown', text: missing.code }), '');
  }
});

test('web-ui 缺少协议原因不从并行、停止、无退出码或终态自由文本推断凭据问题', () => {
  const i = { inst: 'task-1', node: 'task', attempt: 1, phase: 'failed', failedKind: 'crash' };
  const prefix = "节点 'task' 第 1 次尝试失败（分类 crash）：";
  const missing = { ...authError, code: 'MISSING_CREDENTIAL' };
  const exit = { code: 1, wallS: 8 };
  for (const [insts, detail] of [
    [[i, { ...i, inst: 'other' }], 'exit=1 signal=-'],
    [[{ ...i, exit: { ...exit, stopRequested: true } }], 'exit=1 signal=-'],
    [[{ ...i, exit: { ...exit, code: -1 } }], 'exit=1 signal=-'],
    [[{ ...i, exit: { ...exit, code: 0 } }], 'exit=1 signal=-'],
    [[{ ...i, exit, exitReason: 'completed' }], 'exit=1 signal=-'],
    [[i], '其他内容：exit=1 signal=-'], [[i], 'exit=null signal=-'], [[i], 'exit=0 signal=-'],
  ] as [RunDetail['insts'], string][]) {
    const summary = failureSummary({ insts, terminal: { status: 'failed', why: prefix + detail }, verdicts: null });
    assert.equal(canCheckAuth(summary), false);
    assert.equal(failureHint(summary, missing), '');
  }
});

test('web-ui 会话查找、缺档、版本、解码和请求错误分别解释，不展示私有诊断', () => {
  const i = { inst: 'n-1', node: 'n', attempt: 1, phase: 'failed', failedKind: 'crash' };
  for (const [code, expected] of [
    ['no-worktree', /缺少.*查找.*信息/], ['session-not-found', /未找到.*可能未生成或已清理/],
    ['unsupported-version', /不支持.*会话格式/], ['unreadable', /已找到.*无法读取/],
    ['其他错误 session-not-found', /无法读取.*无法确认/],
  ] as const) {
    const text = attemptExplanation(i, {}, false, { reason: code + '：私有路径' });
    assert.match(text, expected);
    assert.ok(!text.includes(code));
    assert.doesNotMatch(text, /私有|请|重试|从未/);
  }
});

test('web-ui 每次尝试独立说明，模拟、会话读取中、不可读和无报错不混淆', () => {
  const i = { inst: 'n-1', node: 'n', attempt: 1, phase: 'failed', failedKind: 'crash' };
  const unknown = sessionEvidence([]);
  const messages = [
    attemptExplanation(i, {}, true, undefined),
    attemptExplanation(i, {}, false, null),
    attemptExplanation(i, {}, false, { reason: 'session-not-found 私有路径' }),
    attemptExplanation({ ...i, exit: { code: 30, wallS: 8 } }, {}, false, unknown),
  ];
  assert.match(messages[0]!, /模拟.*没有会话/);
  assert.match(messages[1]!, /正在读取/);
  assert.match(messages[2]!, /无法读取/);
  assert.match(messages[3]!, /没有.*失败原因/);
  for (const text of messages) assert.doesNotMatch(text, /crash|意外退出|私有|请|重试|重新发起|session-not-found|30/);
  for (const failedKind of ['contract', 'timeout', 'budget-exhausted']) {
    const text = attemptExplanation({ ...i, failedKind, exitReason: 'completed' }, {}, true, unknown);
    assert.equal(text, failureKindLabel(failedKind, true));
    assert.doesNotMatch(text, /已完成|模拟/);
  }
  assert.equal(attemptExplanation({ ...i, phase: 'succeeded', failedKind: undefined }, {}, false, unknown), '');
});

test('web-ui 只解释末行结构化错误，诊断保留原文，普通错误不生成操作提示', () => {
  const i = { inst: 'n-1', node: 'n', attempt: 1, phase: 'failed', failedKind: 'crash', exitReason: 'error' };
  const old = { kind: 'error' as const, time: 1, code: 'AUTH', text: '私有错误' };
  for (const [code, expected] of [
    ['TRANSPORT', /连接失败/], ['INVALID_REQUEST', /未接受.*请求/], ['401', /认证失败/], ['unknown', /执行记录/],
  ] as const) {
    const last = { ...old, time: 2, code, text: 'AUTH 401 私有文本' };
    const evidence = sessionEvidence([old, last]);
    assert.deepEqual(evidence.errors, [old, last]);
    const text = attemptExplanation(i, {}, false, evidence);
    assert.match(text, expected);
    assert.doesNotMatch(text, /私有|401|AUTH|crash|请检查/);
    const fromSession = attemptExplanation({ ...i, exitReason: undefined }, {}, false, evidence);
    assert.match(fromSession, expected);
    if (code === 'TRANSPORT' || code === 'INVALID_REQUEST' || code === 'unknown') assert.match(fromSession, /执行记录.*诊断原文/);
    assert.match(fromSession, code === 'unknown' ? /会话.*错误详情.*执行记录/ : /^会话记录显示：/);
    if (code !== '401') {
      assert.doesNotMatch(text, /认证/);
      assert.equal(failureHint({ instance: i, kind: 'crash', node: i.node, detail: '' }, evidence.last), '');
    }
  }
  const rows = sessionEvidence([old, { kind: 'assistant', time: 2, text: 'AUTH' }]);
  assert.equal(rows.last, undefined);
  assert.doesNotMatch(attemptExplanation(i, {}, false, rows), /认证|私有/);
  assert.doesNotMatch(attemptExplanation({ ...i, exitReason: 'completed' }, {}, false, sessionEvidence([old])), /认证|已完成/);
});

test('web-ui 恢复与启动证据须唯一匹配，不能靠负值或残留会话断言崩溃、停止或认证失败', () => {
  const i = { inst: 'n-1', node: 'n', attempt: 1, phase: 'failed', failedKind: 'crash', exitReason: 'error' };
  const session = sessionEvidence([{ kind: 'error', code: 'AUTH', time: 1, text: '私有' }]);
  for (const [detail, expected] of [
    ['孤儿 attempt 收敛：supervisor 中断后重放', /恢复.*结束记录/],
    ['未收集 attempt 收敛：supervisor 断电', /结果未能登记/],
    ['exit=null signal=-；spawn 失败：私有', /未能启动/],
    ['exit=null signal=SIGTERM。重试已耗尽', /终止信号/],
  ] as const) {
    const terminal = { status: 'failed', why: `节点 'n' 第 1 次尝试失败（进程崩溃 crash）：${detail}` };
    const summary = failureSummary({ insts: [i], terminal, verdicts: null });
    const text = attemptExplanation(i, summary, false, session);
    assert.match(text, expected);
    assert.doesNotMatch(text, /私有|crash|认证|崩溃/);
    assert.equal(failureHint(summary, session.last), '');
    const sibling = { ...i, inst: 'n-other' };
    assert.doesNotMatch(attemptExplanation(sibling, summary, false, session), expected);
    const parallel = failureSummary({ insts: [i, sibling], terminal, verdicts: null });
    assert.doesNotMatch(attemptExplanation(i, parallel, false, session), expected);
  }
  const exit = { code: -1, wallS: 0 };
  assert.doesNotMatch(attemptExplanation({ ...i, exit }, {}, false, session), /崩溃|停止请求|认证|恢复/);
  assert.match(attemptExplanation({ ...i, exit: { ...exit, stopRequested: true } }, {}, false, session), /停止请求/);
  assert.match(attemptExplanation({ ...i, exit: { ...exit, code: 0 } }, {}, false, session), /未能登记/);
});

test('web-ui 验证未过只关联当轮证据，流程内部失败不要求用户排查', () => {
  const verify = { node: 'check', inst: 'check-2', attempt: 2, phase: 'succeeded' };
  const insts = [verify, { ...verify, inst: 'check-1', attempt: 1, phase: 'failed', failedKind: 'crash' }];
  const verdicts = [{ ...verify, path: 'report', verdict: 'red' as const, summary: null, reservations: ['缺少验证'] }];
  for (const why of ["节点 'check' 交付自评未通过（verdict=red）", '反馈预算耗尽：check --verdict:red--> build']) {
    const terminal = { status: 'failed', why };
    const summary = failureSummary({ insts, verdicts, terminal });
    assert.equal(summary.instance, verify);
    assert.equal(failureHint(summary, authError), '');
    const later = { ...verify, inst: 'check-3', attempt: 3 };
    assert.equal(failureSummary({ insts: [...insts, later], verdicts, terminal }).instance, undefined);
  }
  for (const why of ['多个分支在合并时冲突', '未知原因 exit=1', 'fanout 数量解析失败', '孤儿 attempt 收敛', '未收集 attempt 收敛']) {
    const summary = failureSummary({ insts, verdicts, terminal: { status: 'failed', why } });
    assert.equal(summary.instance, undefined);
    assert.equal(failureHint(summary, authError), '');
  }
});

test('web-ui 图库与发起选项共用顺序，保留原始描述、无描述图和注册图次序', () => {
  const automatic = { id: 'compose@2.0.0', source: 'builtin', nodes: 1, description: '规划' };
  const parallel = { id: 'dev-flow@2.0.0', source: 'builtin', nodes: 6 };
  const custom = { id: 'compose-more@1.0.0', source: 'registered', nodes: 2, description: '<自定义>' };
  const regular = { id: 'simple@1.0.0', source: 'builtin', nodes: 1 };
  const graphs = [custom, parallel, automatic, regular];
  const choices = graphChoices(graphs);
  assert.deepEqual(choices, [custom, regular, automatic, parallel]);
  assert.equal(graphs[1], parallel);
  assert.deepEqual(choices.filter(automaticGraph), [automatic]);
  assert.equal(automaticGraph({ ...automatic, source: 'registered' }), false);
  assert.deepEqual(graphChoices([]), []);
});

test('web-ui 侧栏搜索：项目、任务、运行和图均可命中，截断后保留字面匹配的原始大小写', () => {
  const r = { run: 'UniqueId', graph: 'flow@2', task: '前'.repeat(80) + '<Test+?>' + '后'.repeat(80) };
  for (const query of ['PROJECT', 'uniqueid', 'Flow@2', '<test+?>']) {
    const hit = searchRun('project', r, query);
    assert.equal(hit?.[1].toLowerCase(), query.toLowerCase());
  }
  const match = searchExcerpt(r.task, '  <test+?>  ')!;
  assert.equal(match[1], '<Test+?>');
  assert.ok(match.join('').length < r.task.length);
  assert.equal(searchExcerpt('NewProject', 'project')?.[1], 'Project');
  const byGraph = searchRun('project', { ...r, task: '唯一任务摘要' }, 'flow');
  assert.ok(byGraph?.join('').includes('唯一任务摘要'), '同图任务保留可区分的任务内容');
  assert.equal(searchRun('project', { ...r, task: null }, 'missing'), null);
  assert.equal(searchExcerpt(r.task, '  '), null);
  assert.equal(searchExcerpt('İx [a-z]', '[a-z]')?.[1], '[a-z]');
  assert.equal(searchExcerpt('abc', '.*'), null);
});

test('web-ui 图工坊草稿：studioDraftKey 每会话一份，read/save/clear 往返与无 storage 降级', () => {
  assert.equal(studioDraftKey('s1'), 'dsh-orchestra:studioDraft:s1');
  assert.notEqual(studioDraftKey('s1'), studioDraftKey('s2'), '不同会话草稿互不串稿');
  // node:test 环境裸 localStorage 操作即抛（Node 24）——挂 Map 存根验读写往返，收尾还原
  const sg = globalThis as { localStorage?: unknown };
  const sgPrev = sg.localStorage;
  const backing = new Map<string, string>();
  sg.localStorage = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => { backing.set(k, v); },
    removeItem: (k: string) => { backing.delete(k); },
  };
  try {
    assert.equal(readStudioDraft(studioDraftKey('s1')), '', '无草稿 = 空串（真空白）');
    saveStudioDraft(studioDraftKey('s1'), '带测试节点的线性流');
    assert.equal(readStudioDraft(studioDraftKey('s1')), '带测试节点的线性流');
    assert.equal(readStudioDraft(studioDraftKey('s2')), '', '其他会话不受影响');
    clearStudioDraft(studioDraftKey('s1'));
    assert.equal(readStudioDraft(studioDraftKey('s1')), '', '清空后回真空白');
  } finally {
    sg.localStorage = sgPrev;
  }
  // 存储不可写（setItem 抛）：静默降级不炸
  sg.localStorage = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
  try {
    saveStudioDraft(studioDraftKey('s1'), 'x');
    clearStudioDraft(studioDraftKey('s1'));
    assert.equal(readStudioDraft(studioDraftKey('s1')), '');
  } finally {
    sg.localStorage = sgPrev;
  }
});

test('web-ui graph SVG：跨层边按需深弧绕行——与全部节点框零相交且保持曲线形态（修复边被节点遮盖）', () => {
  // d 路径折点解析：M/L 双坐标；C 三次贝塞尔按 24 段采样离散（相交检测对采样折线进行）；
  // 逗号归一为空格（C 参数组以「, 」分隔）
  const foldPts = (d: string): Array<[number, number]> => {
    const toks = d.replace(/,/g, ' ').split(' ').filter((t) => t.length > 0);
    const pts: Array<[number, number]> = [];
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < toks.length; ) {
      const t = toks[i]!;
      if (t === 'M' || t === 'L') {
        cx = Number(toks[i + 1]);
        cy = Number(toks[i + 2]);
        pts.push([cx, cy]);
        i += 3;
      } else if (t === 'C') {
        const c1x = Number(toks[i + 1]);
        const c1y = Number(toks[i + 2]);
        const c2x = Number(toks[i + 3]);
        const c2y = Number(toks[i + 4]);
        const ex = Number(toks[i + 5]);
        const ey = Number(toks[i + 6]);
        for (let k = 1; k <= 24; k++) {
          const s = k / 24;
          const u = 1 - s;
          pts.push([
            u * u * u * cx + 3 * u * u * s * c1x + 3 * u * s * s * c2x + s * s * s * ex,
            u * u * u * cy + 3 * u * u * s * c1y + 3 * u * s * s * c2y + s * s * s * ey,
          ]);
        }
        cx = ex;
        cy = ey;
        i += 7;
      } else i += 1;
    }
    return pts;
  };
  // 线段 × 轴对齐矩形相交（Liang-Barsky）
  const segHitsRect = (
    ax: number, ay: number, bx: number, by: number,
    rx1: number, ry1: number, rx2: number, ry2: number,
  ): boolean => {
    let t0 = 0;
    let t1 = 1;
    const dx = bx - ax;
    const dy = by - ay;
    const clip = (p: number, q: number): boolean => {
      if (p === 0) return q >= 0;
      const s = q / p;
      if (p < 0) {
        if (s > t1) return false;
        if (s > t0) t0 = s;
      } else {
        if (s < t0) return false;
        if (s < t1) t1 = s;
      }
      return true;
    };
    return clip(-dx, ax - rx1) && clip(dx, rx2 - ax) && clip(-dy, ay - ry1) && clip(dy, ry2 - ay) && t0 <= t1;
  };
  // 不变量：全部数据边（直线或采样弧）不进入任何节点框（inset 1.25 容差——锚点贴框缘合法），
  // 采样点全在 viewBox 内（弧最深点不被裁剪）；绕行弧条数与期望一致（按需：能直则直）
  const assertGraph = (doc: GraphDoc, label: string, expectArcs: number, expectSArcs = 0): void => {
    const svg = graphSVG(doc, new Map(), { gates: [], routes: [] });
    assert.ok(!svg.includes(' Q '), `${label}：不再用固定弓高二次曲线（进出段贴行带必遭框遮）`);
    const vbox = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
    assert.ok(vbox !== null, `${label}：viewBox 存在`);
    const W = Number(vbox![1]);
    const H = Number(vbox![2]);
    const rects = [...svg.matchAll(/<rect x="(-?[\d.]+)" y="(-?[\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="12"/g)]
      .map((m) => ({ x1: Number(m[1]), y1: Number(m[2]), x2: Number(m[1]) + Number(m[3]), y2: Number(m[2]) + Number(m[4]) }));
    assert.equal(rects.length, Object.keys(doc.nodes).length, `${label}：节点框全数提取`);
    const paths = [...svg.matchAll(/<path class="gedge" d="([^"]+)" \/>/g)].map((m) => m[1]!);
    assert.equal(paths.length, doc.edges.reduce((s, e) => s + e.from.length, 0), `${label}：数据边全数提取`);
    // 弧形态机械分类：深弧（span>1 绕行）两控制点 y 相同 x 不同；S 弧（span=1 smoothstep）两控制点
    // x 相同 y 不同；两者都须零穿框（下方统一检测）。按需语义：能直则直。
    const ctrlOf = (d: string): number[][] => {
      const m = / C ([\d.-]+) ([\d.-]+), ([\d.-]+) ([\d.-]+),/.exec(d);
      return m === null ? [] : [[Number(m[1]), Number(m[2])], [Number(m[3]), Number(m[4])]];
    };
    const deepArcs = paths.filter((d) => {
      const c = ctrlOf(d);
      return c.length === 2 && c[0]![1] === c[1]![1] && c[0]![0] !== c[1]![0];
    });
    const sArcs = paths.filter((d) => {
      const c = ctrlOf(d);
      return c.length === 2 && c[0]![0] === c[1]![0] && c[0]![1] !== c[1]![1];
    });
    assert.equal(deepArcs.length, expectArcs, `${label}：绕行深弧条数（按需绕行：直线不穿框保持直边）`);
    assert.equal(sArcs.length, expectSArcs, `${label}：走廊 S 弧条数（span=1 异行 smoothstep）`);
    for (const d of paths) {
      const pts = foldPts(d);
      for (const [px, py] of pts) {
        assert.ok(px >= 0 && px <= W && py >= 0 && py <= H, `${label}：边采样点 (${px},${py}) 在 viewBox 内（弧深不被裁剪）`);
      }
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, ay] = pts[i]!;
        const [bx, by] = pts[i + 1]!;
        for (const rc of rects) {
          assert.ok(
            !segHitsRect(ax, ay, bx, by, rc.x1 + 1.25, rc.y1 + 1.25, rc.x2 - 1.25, rc.y2 - 1.25),
            `${label}：边段 (${ax},${ay})→(${bx},${by}) 不得进入节点框 ${JSON.stringify(rc)}（边绘制在节点之下，穿框即被遮盖）`,
          );
        }
      }
    }
  };

  // dev-flow 主样张：requirement→testing(span3)/requirement→coding(span2)/coding→deploy(span2) 恰 3 条深弧
  assertGraph(devFlowDoc(), 'dev-flow', 3);
  // 单行图跨层：无行间可绕，弧最深点由 botExtra 动态吸收（viewBox 不裁剪）
  assertGraph(mkDoc(['a', 'b', 'c'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'a', to: 'c' }]), '单行图', 1);
  // 异行斜边 + 坐标对齐（coordCenter）：t 按 fan-in 邻居重心 0.5→row1，n1→t 对齐成同行直线（零深弧）、
  // k→t 变 S 弧——对齐让长边自然松绑，这正是吸收 d3-dag 坐标分配的收益
  assertGraph(
    mkDoc(['n0', 'n1', 'm', 'k', 't'], [{ from: 'n0', to: 'm' }, { from: 'm', to: 'k' }, { from: 'k', to: 't' }, { from: 'n1', to: 't' }]),
    '异行斜边',
    0, 1,
  );
  // a 按 fan-in 邻居重心对齐到 row1：a→c 同行直线（不穿框保持直边），b→c 出一条 S 弧
  assertGraph(
    mkDoc(['n0', 'n1', 'n2', 'a', 'b', 'c'], [
      { from: 'n0', to: 'b' }, { from: 'b', to: 'c' }, { from: 'a', to: 'c' },
    ]),
    '斜线不绕',
    0, 1,
  );
});

test('web-ui graph SVG：箭头色随边（context-stroke 单 marker）+ 同节点出边同锚点出发', async () => {
  const { CSS } = await import('../src/web/ui/style.ts');
  const doc = devFlowDoc();
  const svg = graphSVG(doc, new Map(), { gates: [], routes: [] });
  // 箭头 marker：单例 + fill=context-stroke（色继承引用边 stroke——灰边灰箭头、触发回边红边红箭头，
  // 边色 token 改值零配置跟随；旧 arr/arrR 硬编码色与 CSS 双处维护必漂移）
  const markerSeg = /<marker [\s\S]*?<\/marker>/.exec(svg);
  assert.ok(markerSeg !== null, '箭头 marker 存在');
  assert.equal((svg.match(/<marker /g) ?? []).length, 1, '单一箭头 marker（无按色分裂的 marker 家族）');
  assert.ok(markerSeg![0].includes('fill="context-stroke"'), 'marker fill=context-stroke');
  assert.ok(!markerSeg![0].includes('fill="#'), 'marker 无硬编码色值');
  assert.ok(!CSS.includes('arrR'), 'CSS 无 arrR 引用（旧红箭头 marker 已并入统一 context-stroke marker）');
  assert.ok(/\.gsvg \.groute-on \{[^}]*marker-end: url\(#arr\)/.test(CSS), '触发回边引用同一 marker（红边红箭头）');
  // 起点归一（不变量）：同节点全部出边共享同一 M 锚点（右缘中点）——锚点错开观感即漂移（用户裁决）
  // dev-flow：成员边 7 条（1+2+2+2），fan-out 折叠后唯一起点 4 个（requirement×3 / coding×2 / 其余各 1）
  const starts = [...svg.matchAll(/<path class="gedge" d="M ([\d.-]+) ([\d.-]+)/g)].map((m) => `${m[1]},${m[2]}`);
  assert.equal(starts.length, 7, '数据边全数（fan-in 成员展开计）');
  const uniq = new Set(starts);
  assert.equal(uniq.size, 4, '7 条边 4 个唯一起点：fan-out 节点（requirement×3 / coding×2）不漂移');
});

test('web-ui layoutGraph：decross 重心扫荡消交叉（吸收 d3-dag decrossTwoLayer-barycenter）+ 确定性', () => {
  // 声明序必交叉：p(0)→s、q(1)→r，若 L1 保持声明序 r(0),s(1) 则两边交叉；
  // decross 按邻居重心重排后 s 上 r 下，两行平行零交叉
  const doc = mkDoc(['p', 'q', 'r', 's'], [{ from: 'p', to: 's' }, { from: 'q', to: 'r' }]);
  const pos = layoutGraph(doc);
  assert.equal(pos.s!.layer, 1, '分层不变（decross 只动行序）');
  assert.equal(pos.r!.layer, 1, '分层不变');
  // 不变量是零交叉本身（哪一层被重排是实现自由度）：两条边层内序方向一致即平行无交叉
  const dir = (a: string, b: string): number => Math.sign(pos[a]!.row - pos[b]!.row);
  assert.equal(dir('p', 'q'), dir('s', 'r'), 'p→s 与 q→r 平行无交叉（重心扫荡消解声明序交叉）');
  // 确定性：同图重复布局结果逐字节同（refetch 重绘不跳变）
  assert.deepEqual(layoutGraph(doc), pos, '同图两次布局同构（确定性）');
  // 无数据邻居节点保位（resolve 型）：不因重心参与被误挪
  const df = devFlowDoc();
  const dfPos = layoutGraph(df);
  assert.equal(dfPos.resolve!.row, 1, '无数据边节点（resolve）保持声明序位');
  assert.equal(dfPos.requirement!.row, 0, '主链节点重心归位');
});

test('web-ui 验证证据行（ADR-027 报而不红）：计数 → 失败明细 → 保留项 → 未验证项；没有证据不出行；坏形字段宽容缺席', () => {
  assert.deepEqual(evidenceRows({}), []);
  assert.deepEqual(evidenceRows(parseVerdictEvidence(null)), []);
  assert.deepEqual(evidenceRows(parseVerdictEvidence('not an object')), []);
  const full = parseVerdictEvidence({
    checks: [{ item: 'A1', pass: true, detail: '命令 x 退出 0' }, { item: 'A2', pass: false, detail: '期望 y 实际 z' }, { item: '坏行', pass: 'yes' }, null],
    reservations: ['A3 字面不符但实质成立', '', 42],
    unverified: ['提交信息在沙箱内不可核验'],
  });
  assert.deepEqual(full, {
    checks: [{ item: 'A1', pass: true, detail: '命令 x 退出 0' }, { item: 'A2', pass: false, detail: '期望 y 实际 z' }],
    reservations: ['A3 字面不符但实质成立'],
    unverified: ['提交信息在沙箱内不可核验'],
  });
  assert.deepEqual(evidenceRows(full), [
    { kind: 'count', text: '验收明细：2 条，1 过 1 败' },
    { kind: 'fail', text: 'A2：期望 y 实际 z' },
    { kind: 'reservation', text: 'A3 字面不符但实质成立' },
    { kind: 'unverified', text: '提交信息在沙箱内不可核验' },
  ]);
  // 只有保留项、没有 checks：不出计数行（只带了新字段的制品）
  assert.deepEqual(evidenceRows({ reservations: ['r'] }), [{ kind: 'reservation', text: 'r' }]);
  // 失败条目没有 detail：不留悬空的冒号
  assert.equal(evidenceRows(parseVerdictEvidence({ checks: [{ item: 'A9', pass: false }] }))[1]!.text, 'A9');
  // checks 为空数组视为没有明细
  assert.deepEqual(evidenceRows(parseVerdictEvidence({ checks: [] })), []);
});

test('web-ui Git 产出失败只补充同一最终尝试未恢复的命令受阻事实', () => {
  const i = { inst: 'work-2', node: 'work', attempt: 2, phase: 'failed', failedKind: 'contract', branch: 'run/id/work-2',
    contractProblems: ['outputs.code: branch run/id/work-2 has empty diff vs base ' + 'b'.repeat(40)],
    exitReason: 'completed', exit: { code: 0, wallS: 2 }, retry: false };
  const data = { terminal: { status: 'failed', why: "节点 'work' 第 2 次尝试失败（产物契约不符 contract）" },
    insts: [i], verdicts: null };
  const summary = failureSummary(data);
  const failed = { kind: 'tool', name: 'pwsh', callId: 'a', hasResult: true, time: 1, argsPreview: 'private',
    isError: true, errorCode: 'SANDBOX_UNSUPPORTED_POLICY', diagnosis: 'acl-extra-root', resultOrder: 1 } as const;
  const edited = { kind: 'tool', name: 'edit', callId: 'e', hasResult: true, time: 2, argsPreview: 'private',
    isError: false, resultOrder: 2 } as const;
  const denied = { ...failed, callId: 'b', diagnosis: 'approval-unavailable', errorCode: undefined, resultOrder: 3 } as const;
  const rows = [failed, edited, denied];
  const source = { inst: i.inst, complete: true };
  const ev = sessionEvidence(rows, source);
  assert.equal(ev.errors.length, 0);
  assert.equal(ev.toolFailures.length, 2);
  assert.match(ev.toolFailures[1]!.detail, /审批.*不可用/);
  assert.doesNotMatch(JSON.stringify(ev), /private/);
  assert.deepEqual(convergeRows(rows), [failed, denied]);
  assert.match(failureResult(summary, ev), /限制.*命令.*未检测到.*改动/);
  assert.match(attemptExplanation(i, summary, false, ev), /文件编辑.*Windows.*额外目录.*Git/);
  assert.equal(failureHint(summary, ev.last), '');
  const generic = sessionEvidence([{ ...failed, diagnosis: undefined }], source);
  assert.match(failureResult(summary, generic), /沙箱策略/);
  assert.doesNotMatch(attemptExplanation(i, summary, false, generic), /Windows|额外目录/);
  const success = { ...edited, name: 'pwsh', resultOrder: 4 };
  for (const evidence of [null, undefined, { reason: 'unreadable' }, sessionEvidence(rows),
    sessionEvidence(rows, { ...source, complete: false }), sessionEvidence(rows, { ...source, inst: 'work-1' }),
    sessionEvidence([success, ...rows], source), sessionEvidence([{ ...failed, name: 'read' }], source),
    sessionEvidence([{ kind: 'user', time: 0, text: 'SANDBOX_UNSUPPORTED_POLICY' }], source)]) {
    assert.equal(failureResult(summary, evidence), '这一步未检测到可交付的文件改动。');
  }
  for (const insts of [[i, { ...i, slot: 1, inst: 'parallel' }], [i, { ...i, attempt: 3, phase: 'succeeded' }],
    [{ ...i, retry: true }], [{ ...i, branch: 'other' }], [{ ...i, exitReason: 'error' }]]) {
    assert.doesNotMatch(failureResult(failureSummary({ ...data, insts }), ev), /命令|沙箱/);
  }
  assert.doesNotMatch(attemptExplanation(i, summary, true, ev), /命令|沙箱/);
});

test('web-ui 不展示底层权限说明，保留其他配置指引', () => {
  assert.equal(launchGuide({ warnings: ['windows-full-access'] }), null, '仅权限告警时不产生任何提示');
  const combined = launchGuide({ warnings: ['credentials-unconfirmed', 'windows-full-access'] })!;
  assert.match(combined.title, /凭据/);
  assert.match(JSON.stringify(combined), /dsh web/);
  assert.doesNotMatch(JSON.stringify(combined), /全权限|工作区外|danger-full-access/);
});

test('web-ui 预检不可用时只说明可重试或直接提交，不出现权限顾虑文案', () => {
  const guide = launchGuide(null)!;
  assert.equal(guide.title, '暂时无法检查运行环境。可以重试，也可以直接提交。');
  assert.doesNotMatch(JSON.stringify(guide), /Windows|全权限|工作区外|danger-full-access/);
});

test('web-ui 视觉能力预检：自动图、全部支持、声明未知都不出文案；仅确定不支持或送图受阻时给可操作提示', () => {
  assert.equal(inputVisionSummary({ imageDelivery: 'native', mode: 'automatic' }), '');
  assert.equal(inputVisionSummary({ imageDelivery: 'native', mode: 'explicit', total: 2, withoutVision: 0, unknown: 0 }), '');
  assert.equal(inputVisionSummary({ imageDelivery: 'native', mode: 'explicit', total: 2, withoutVision: 0, unknown: 2 }), '');
  assert.equal(inputVisionSummary({ imageDelivery: 'native', mode: 'unavailable', reason: '图不可读' }), '');
  const blocked = inputVisionSummary({ imageDelivery: 'blocked', mode: 'explicit', total: 1, withoutVision: 0 });
  assert.match(blocked, /无法把图片发送给模型/);
  assert.match(blocked, /安装节点增强组件|移除图片/);
  const noVision = inputVisionSummary({ imageDelivery: 'native', mode: 'explicit', total: 3, withoutVision: 2, unknown: 1 });
  assert.match(noVision, /2 个节点.*不支持图片输入/);
  assert.match(noVision, /改选支持图片的模型|移除图片/);
  for (const text of [blocked, noVision]) {
    assert.doesNotMatch(text, /不代表|不得声称|验收|自动图尚未形成|逐节点判断/);
  }
});

test('web-ui 实例统计：fanout 并行轨按实例计，重试按次尝试计', () => {
  // 无并行轨：每实例即一次尝试（真机 dev-flow 6 实例的口径）
  assert.equal(instsStatLabel([{ attempt: 1 }, { attempt: 2 }]), '2 次尝试');
  // fanout：两轨各一次尝试 → 2 个实例（2 轨并行），不说成「2 次尝试」
  assert.equal(instsStatLabel([{ attempt: 1, slot: 1 }, { attempt: 1, slot: 2 }]), '2 个实例（2 轨并行）');
  // 混合：非 fanout 的重试实例与并行轨并存
  assert.equal(instsStatLabel([{ attempt: 1 }, { attempt: 2 }, { attempt: 1, slot: 1 }]), '3 个实例（1 轨并行）');
  assert.equal(instsStatLabel([]), '0 次尝试');
});

test('web-ui 运行时读面（ADR-032）：run 页头行短名 + 节点会话不可用人话（codex / 旧日志缺席同口径）', () => {
  // 头行短名：与发起表单的选项词表一致；旧日志没有 run_started.runtime = dsh（status 读面同口径）
  assert.equal(runtimeLabel('codex'), 'Codex');
  assert.equal(runtimeLabel('dsh'), 'dsh');
  assert.equal(runtimeLabel(undefined), 'dsh');
  // 列表行标记：缺省 dsh 与旧日志不标（不制造噪音），Codex 标出
  assert.equal(runtimeTag('codex'), 'Codex');
  assert.equal(runtimeTag('dsh'), null);
  assert.equal(runtimeTag(undefined), null);
  // 节点会话页与抽屉/执行记录共用同一句人话：生产方的 reason 代码词不进正文
  const codex = unavailableSession('unsupported-runtime：Lura 读面不解析 Codex 会话档；节点会话由 Codex 自行落盘（早期运行的一次性会话未保存），用 codex resume 或 Codex 桌面端按实例 worktree 目录查看；节点工具与用量见运行时事件');
  assert.match(codex, /Codex 运行时/);
  assert.match(codex, /由 Codex 自己保存/);
  assert.match(codex, /codex resume/);
  assert.doesNotMatch(codex, /unsupported-runtime/);
  assert.match(unavailableSession('no-worktree：x'), /缺少/);
  assert.match(unavailableSession('session-not-found：x'), /未找到会话记录/);
  assert.match(unavailableSession('unreadable：x'), /无法读取/);
  assert.match(unavailableSession('something-new：y'), /无法读取会话记录/);
});
test('web-ui 附件发起表单：request 是 application/json 字段，文件部分统一为 files/upload.bin（服务端契约）', async () => {
  const png = new Blob([Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'))], { type: 'image/png' });
  const form = buildLaunchFormData({ task: '按图处理', runtime: 'dsh', fake: true, attachments: [{ name: 'a.png', mediaType: 'image/png' }] }, [png]);
  const request = form.get('request');
  assert.ok(request instanceof Blob, 'request 必须是 Blob（浏览器会给它补 filename="blob"，服务端只按类型判定）');
  assert.equal(request.type, 'application/json', 'request 部分的 Content-Type 必须是 application/json');
  assert.deepEqual(JSON.parse(await request.text()), { task: '按图处理', runtime: 'dsh', fake: true, attachments: [{ name: 'a.png', mediaType: 'image/png' }] });
  const files = form.getAll('files');
  assert.equal(files.length, 1);
  assert.ok(files[0] instanceof File);
  assert.equal(files[0].name, 'upload.bin', '客户端文件名不下传');
  assert.equal(files[0].type, 'image/png');
  assert.equal(form.get('request.json'), null);
  // 入口选择与附件清单绑定：纯复用（零上传）也走 multipart，否则服务端会拒绝 JSON 形态的附件计划
  assert.equal(launchUsesMultipart({ task: '纯文本' }, []), false);
  assert.equal(launchUsesMultipart({ task: '', attachments: [{ run: 'r1', index: 0 }] }, []), true);
  assert.equal(launchUsesMultipart({ task: '' }, [png]), true);
});
test('web-ui 附件加入计划：同批中被拒文件不阻断其余文件，结果与文件一一对应且按用户顺序', () => {
  const file = (name: string, size: number, type = '') => ({ name, size, type });
  const plan = planAttachmentAdditions([{ size: 10 }], [file('a.png', 100, 'IMAGE/PNG'), file('empty.txt', 0), file('b.pdf', 200), file('huge.bin', MAX_ATTACHMENT_BYTES + 1)]);
  assert.deepEqual(plan.map(entry => entry.addition?.name ?? null), ['a.png', null, 'b.pdf', null]);
  assert.equal(plan[0]!.addition?.mediaType, 'image/png', '媒体类型去空白并小写化');
  assert.equal(plan[2]!.addition?.mediaType, 'application/octet-stream', '浏览器未给出类型时按二进制流');
  assert.match(plan[1]!.rejection!, /empty\.txt.*空文件/);
  assert.match(plan[3]!.rejection!, /huge\.bin.*单文件/);
  // 合计上限：已有与已接受的大小累计后判定，被拒项不计入后续累计
  const existing = [{ size: MAX_INPUT_BYTES - 150 }];
  const total = planAttachmentAdditions(existing, [file('x.bin', 100), file('y.bin', 100), file('z.bin', 50)]);
  assert.deepEqual(total.map(entry => entry.addition?.name ?? null), ['x.bin', null, 'z.bin']);
  assert.match(total[1]!.rejection!, /合计/);
  // 数量上限：到达上限后的文件逐个被拒，并说明原因
  const full = planAttachmentAdditions(Array.from({ length: MAX_ATTACHMENTS - 1 }, () => ({ size: 1 })), [file('p.txt', 1), file('q.txt', 1)]);
  assert.deepEqual(full.map(entry => entry.addition !== undefined), [true, false]);
  assert.ok(full[1]!.rejection!.includes(`超出 ${MAX_ATTACHMENTS} 个附件的数量上限`), full[1]!.rejection);
});

test('web-ui 附件拒绝提示：列出前三个原因，其余以数量概括；无拒绝时不显示', () => {
  assert.equal(attachmentRejectionNotice([]), '');
  assert.equal(attachmentRejectionNotice(['「a」是空文件']), '未添加 1 个文件：「a」是空文件。');
  const many = attachmentRejectionNotice(['一', '二', '三', '四']);
  assert.equal(many, '未添加 4 个文件：一；二；三 等。');
});

test('web-ui 附件命名：拖自网页的 GUID 名还原为 image 并补扩展名，其余无扩展名图片只补扩展名；长度上限给扩展名让位', () => {
  assert.equal(withImageExtension('9e1334a8-d477-41fd-bbf1-a52842eac367', 'image/png'), 'image.png', 'Chromium 的 GUID 词干还原为 image');
  assert.equal(withImageExtension('9E1334A8-D477-41FD-BBF1-A52842EAC367', 'image/gif'), 'image.gif', 'GUID 判定不分大小写');
  assert.equal(withImageExtension('9e1334a8-d477-41fd-bbf1-a52842eac367', 'application/octet-stream'), '9e1334a8-d477-41fd-bbf1-a52842eac367', '非原生图片不改名');
  assert.equal(withImageExtension('photo', 'image/jpeg'), 'photo.jpg');
  assert.equal(withImageExtension('photo.JPG', 'image/png'), 'photo.JPG', '已有扩展名不改写');
  assert.equal(withImageExtension('notes', 'text/plain'), 'notes', '非原生图片不补');
  assert.equal(withImageExtension('x', 'image/svg+xml'), 'x', 'SVG 不在原生图片之列');
  const long = withImageExtension('a'.repeat(MAX_ATTACHMENT_NAME_CHARS), 'image/webp');
  assert.equal(Array.from(long).length, MAX_ATTACHMENT_NAME_CHARS);
  assert.ok(long.endsWith('.webp'), long);
  const planned = planAttachmentAdditions([], [{ name: '26263378-f4be-45ef-a803-7c1ffc61b51b', size: 10, type: 'image/png' }]);
  assert.equal(planned[0]!.addition?.name, 'image.png', '加入计划走同一命名');
});


test('ADR-041 auth repair uses the failure attempt runtime, keeping dsh setup on dsh only', () => {
  for (const [runtime, command] of [['codex', 'codex login status'], ['agy', 'agy login --status']] as const) {
    const instance = {
      inst: 'dev-2', node: 'dev', attempt: 2, phase: 'failed', failedKind: 'crash', runtime,
      exitReason: 'error', exit: { code: 1, wallS: 2 }, authIssue: 'authentication' as const,
    };
    const summary = { instance, node: 'dev', kind: 'crash', detail: '' } as const;
    assert.match(failureHint(summary, undefined, 'dsh'), runtime === 'codex' ? /Codex/ : /Antigravity/);
    assert.doesNotMatch(failureHint(summary, undefined, 'dsh'), /dsh/);
    assert.ok(runtimeAuthSteps(runtime).some(step => typeof step !== 'string' && step.command === command));
    assert.doesNotMatch(JSON.stringify(runtimeAuthSteps(runtime)), /DSH_HOME|dsh web/);
    assert.equal(failureHint({ ...summary, instance: { ...instance, exit: { ...instance.exit, stopRequested: true } } }), '');
  }
  assert.match(JSON.stringify(runtimeAuthSteps('dsh')), /DSH_HOME.*dsh web/);
});
