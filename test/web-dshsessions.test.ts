import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert';
import { zstdCompressSync, constants as zc } from 'node:zlib';
import {
  projectKey,
  scanZstdFrames,
  decodeZstdFrames,
  parseSessionLog,
  parseSessionHeader,
  foldChatRows,
  KNOWN_SESSION_FORMAT_VERSIONS,
} from '../src/web/dshsessions.ts';

/**
 * M20 T20.1（ADR-012 决策 3）：dsh 会话读面三件纯函数——projectKey 反查键、zstd 多帧解码、
 * surface 事件折叠。格式依据 deepseek-harness（MIT）format.ts / zstd.ts / chunk-rows.ts / types.ts，
 * 用例全部离线合成（node:zlib 造帧、手写事件行），零真实会话档依赖。
 */

// ---------------------------------------------------------------- projectKey

test('dshsessions: projectKey 基本向量（分隔符折叠/安全字符直通/-- 包裹）', () => {
  strictEqual(projectKey('/home/u/proj'), '--home-u-proj--');
  strictEqual(projectKey('/home/wsl_ywf/.dsh-orchestra/projects/demo/repo'), '--home-wsl_ywf-.dsh-orchestra-projects-demo-repo--');
  strictEqual(projectKey('C:\\Users\\x\\proj'), '--C-Users-x-proj--');
  strictEqual(projectKey('/'), '--root--');
  strictEqual(projectKey('//a'), '--a--');
  throws(() => projectKey(''));
});

test('dshsessions: projectKey 不安全字符 ~XXXX 转义（含 ~ 自身；相邻转义间无分隔符）', () => {
  // 中 = U+4E2D，文 = U+6587；~ 是转义引导符自身必转义；只有 / \ : 产 `-`
  strictEqual(projectKey('/home/中文/proj'), '--home-~4E2D~6587-proj--');
  strictEqual(projectKey('/a~b'), '--a~007Eb--');
  strictEqual(projectKey('/a b'), '--a~0020b--');
});

test('dshsessions: projectKey 251 截断可全碰撞（反查必须 header.cwd 精确匹配的原因）', () => {
  const a = `/${'a'.repeat(300)}`;
  const b = `/${'a'.repeat(260)}zzz`; // 两 cwd 不同
  const ka = projectKey(a);
  strictEqual(ka.length, 255); // -- + 251 + --
  strictEqual(ka, projectKey(b), '前 251 字符相同的不同 cwd 得同一目录名——目录名不可当唯一键');
});

// ---------------------------------------------------------------- zstd 多帧

test('dshsessions: 多帧档案逐帧解压拼接（zstdDecompressSync 拼接直解只出首帧的陷阱绕行）', () => {
  const f1 = zstdCompressSync(Buffer.from('{"type":"session"}\n'));
  const f2 = zstdCompressSync(Buffer.from('{"type":"user/message"}\n'));
  const f3 = zstdCompressSync(Buffer.from('{"type":"assistant/message"}\n'));
  const out = decodeZstdFrames(Buffer.concat([f1, f2, f3]));
  strictEqual(out.toString(), '{"type":"session"}\n{"type":"user/message"}\n{"type":"assistant/message"}\n');
});

test('dshsessions: 带 checksum 旗标的帧同样可游走（dsh 写侧 CHECKSUM_OPTIONS 形态）', () => {
  const frame = zstdCompressSync(Buffer.from('x'.repeat(64)), { params: { [zc.ZSTD_c_checksumFlag]: 1 } });
  const scan = scanZstdFrames(Buffer.concat([frame, frame]));
  strictEqual(scan.frames.length, 2);
  strictEqual(decodeZstdFrames(Buffer.concat([frame, frame])).toString(), 'x'.repeat(128));
});

test('dshsessions: 撕裂尾帧拒绝、坏魔数拒绝（诚实降级的上游信号）', () => {
  const f1 = zstdCompressSync(Buffer.from('abc'));
  const f2 = zstdCompressSync(Buffer.from('defgh'));
  const torn = Buffer.concat([f1, f2]).subarray(0, f1.length + 3);
  throws(() => decodeZstdFrames(torn), /torn zstd frame/);
  throws(() => decodeZstdFrames(Buffer.from('not-zstd-at-all!!')), /invalid frame magic/);
  const single = scanZstdFrames(f1);
  strictEqual(single.tornStart, undefined, '完整单帧无撕裂');
});

// ---------------------------------------------------------------- 会话解析 + 折叠

const HEADER = '{"type":"session","version":0,"id":"s1","createdAt":1,"cwd":"/w","delegationDepth":0}';
const USER = (seq: number, text: string, extra = '') =>
  `{"type":"user/message","seq":${seq},"time":${seq + 1},"surfaceOp":"append","data":{"id":"m${seq}","role":"user","content":[{"type":"text","text":${JSON.stringify(text)}}],"source":{"kind":"user"}}${extra}}`;
const ASSISTANT = (seq: number, blocks: unknown[], usage?: Record<string, number>) =>
  `{"type":"assistant/message","seq":${seq},"time":${seq + 1},"surfaceOp":"append","data":{"turn":1,"step":1,"message":{"id":"a${seq}","role":"assistant","content":${JSON.stringify(blocks)},"source":{"kind":"model"}}${usage ? `,"usage":${JSON.stringify(usage)}` : ''}}}`;
const TOOL_CALL = (seq: number, callId: string, name: string, args: string) =>
  `{"type":"tool/call","seq":${seq},"time":${seq + 1},"data":{"turn":1,"step":1,"callId":${JSON.stringify(callId)},"name":${JSON.stringify(name)},"arguments":${JSON.stringify(args)}}}`;
const TOOL_RESULT = (seq: number, callId: string, isError: boolean) =>
  `{"type":"tool/result","seq":${seq},"time":${seq + 1},"surfaceOp":"append","data":{"turn":1,"step":1,"message":{"id":"r${seq}","role":"user","content":[{"type":"tool-result","toolCallId":${JSON.stringify(callId)},"content":[{"type":"text","text":"out"}],"isError":${isError}}],"source":{"kind":"tool","callId":${JSON.stringify(callId)}}}}}`;

test('dshsessions: parseSessionLog 头行解析 + chunk 打包行展开不破坏行序', () => {
  const chunksRow = '{"type":"text-chunks","seq0":3,"time0":4,"data":{"turn":1,"step":2,"index":0,"dt":[1,1],"texts":["a","b","c"]}}';
  const log = parseSessionLog([HEADER, USER(0, 'hi'), chunksRow, TOOL_CALL(6, 'c1', 'bash', '{}')].join('\n'));
  strictEqual(log.header.id, 's1');
  strictEqual(log.header.cwd, '/w');
  strictEqual(log.events.length, 5, '打包行展开为 3 个 assistant/chunk 事件');
  const chunkEvents = log.events.filter((e) => (e as { type: string }).type === 'assistant/chunk');
  deepStrictEqual((chunkEvents[1] as { seq: number }).seq, 4, '成员 seq = seq0 + k');
});

test('dshsessions: 头行形状守卫与版本常量（拒读门禁的上游依据）', () => {
  deepStrictEqual([...KNOWN_SESSION_FORMAT_VERSIONS], [0, 3, 4], 'v0（0.1.5-rc.1 前）/v3（rc.1 起）/v4（0.2.2-rc.1 起）三代放行');
  strictEqual(parseSessionHeader(JSON.parse('{"type":"session","version":0,"id":"x","createdAt":1,"delegationDepth":0}'))?.id, 'x');
  strictEqual(parseSessionHeader(JSON.parse('{"type":"session","version":4,"id":"s4","createdAt":1,"delegationDepth":0,"isSeeded":false}'))?.id, 's4', 'v4 头行新增 isSeeded 字段宽容过闸（宽容头解析只挑消费字段）');
  strictEqual(parseSessionHeader(JSON.parse('{"type":"user/message"}')), null);
  throws(() => parseSessionLog('{"type":"user/message"}\n'), /not a session header/);
  throws(() => parseSessionLog(`${HEADER}\n{broken json`), /unparsable line 2/);
});

test('dshsessions: 三类 surface 事件 + tool/call 关联折叠为聊天行', () => {
  const log = parseSessionLog([
    HEADER,
    USER(0, '跑起来'),
    ASSISTANT(1, [{ type: 'reasoning', text: '想想' }, { type: 'text', text: '开跑' }], { input: 10, output: 5 }),
    TOOL_CALL(2, 'c1', 'bash', '{"cmd":"ls"}'),
    TOOL_RESULT(3, 'c1', false),
    TOOL_RESULT(4, 'c9', true), // 无对应 call（日志裁剪场景）→ 兜底行
    '{"type":"turn/end","seq":5,"time":6,"data":{"turn":1,"reason":{"kind":"completed"}}}',
  ].join('\n'));
  const rows = foldChatRows(log.events);
  strictEqual(rows.length, 4);
  strictEqual(rows[0]?.kind, 'user');
  strictEqual((rows[0] as { text: string }).text, '跑起来');
  const a = rows[1] as Extract<(typeof rows)[number], { kind: 'assistant' }>;
  strictEqual(a.text, '开跑');
  strictEqual(a.reasoning, '想想');
  deepStrictEqual(a.usage, { input: 10, output: 5 });
  const t = rows[2] as Extract<(typeof rows)[number], { kind: 'tool' }>;
  strictEqual(t.name, 'bash');
  strictEqual(t.hasResult, true);
  strictEqual(t.isError, false);
  strictEqual(t.argsPreview, '{"cmd":"ls"}');
  const orphan = rows[3] as Extract<(typeof rows)[number], { kind: 'tool' }>;
  strictEqual(orphan.hasResult, true, '孤儿 result 也有兜底行');
  strictEqual(orphan.isError, true);
});

test('dshsessions: surfaceOp replace 按 surface 序号替换（compaction 摘要语义）', () => {
  const replaceRow = `{"type":"user/message","seq":5,"time":6,"surfaceOp":{"op":"replace","start":0,"end":1},"sourceEventSeqs":[0,1],` +
    `"data":{"id":"m9","role":"user","content":[{"type":"text","text":"[摘要] 前两行压实"}],"source":{"kind":"plugin","plugin":"compaction"}}}`;
  const rows = foldChatRows(parseSessionLog([HEADER, USER(0, '旧1'), ASSISTANT(1, [{ type: 'text', text: '旧2' }]), replaceRow].join('\n')).events);
  strictEqual(rows.length, 1);
  strictEqual((rows[0] as { text: string }).text, '[摘要] 前两行压实');
});

test('dshsessions: 未知事件类型与未知内容块宽容过闸（词表可增长，展示层向后兼容）', () => {
  const future = '{"type":"some/future-event","seq":2,"time":3,"data":{"x":1}}';
  const rows = foldChatRows(parseSessionLog([
    HEADER,
    USER(0, 'q'),
    ASSISTANT(1, [{ type: 'fancy-block', payload: 1 }, { type: 'text', text: '可见' }]),
    future,
  ].join('\n')).events);
  const a = rows[1] as Extract<(typeof rows)[number], { kind: 'assistant' }>;
  strictEqual(a.text, '[block:fancy-block]可见', '未知块占位不吞、文本块保留');
});

test('dshsessions: assistant 内容块的 tool-call 不占位（工具调用由 tool/call 独立成行，重复占位是噪音）', () => {
  const rows = foldChatRows(parseSessionLog([
    HEADER,
    ASSISTANT(1, [
      { type: 'reasoning', text: '想想' },
      { type: 'tool-call', name: 'bash', arguments: '{"cmd":"ls"}' },
      { type: 'text', text: '跑完' },
    ]),
    TOOL_CALL(2, 'c1', 'bash', '{"cmd":"ls"}'),
    TOOL_RESULT(3, 'c1', false),
  ].join('\n')).events);
  const a = rows[0] as Extract<(typeof rows)[number], { kind: 'assistant' }>;
  strictEqual(a.text, '跑完', 'tool-call 块不进可见文本');
  strictEqual(a.reasoning, '想想');
  strictEqual((rows[1] as Extract<(typeof rows)[number], { kind: 'tool' }>).name, 'bash');
  // 纯工具回合（无 text 块）→ 空正文，不产 [block:tool-call] 占位（视图据此收敛折叠）
  const rows2 = foldChatRows(parseSessionLog([
    HEADER,
    ASSISTANT(4, [{ type: 'reasoning', text: '想想' }, { type: 'tool-call', name: 'bash', arguments: '{}' }]),
  ].join('\n')).events);
  strictEqual((rows2[0] as Extract<(typeof rows2)[number], { kind: 'assistant' }>).text, '');
});

test('dshsessions: 长参数截断为 200 字符预览（行模型不携带全量参数）', () => {
  const long = 'x'.repeat(500);
  const rows = foldChatRows(parseSessionLog([HEADER, TOOL_CALL(0, 'c1', 'edit', long)].join('\n')).events);
  strictEqual((rows[0] as { argsPreview: string }).argsPreview.length, 200);
});

// ---------------------------------------------------------------- 节点自报错误

const FINISH_ERROR = (seq: number, message: string, code: string) =>
  `{"type":"assistant/chunk","seq":${seq},"time":${seq + 1},"data":{"turn":1,"step":1,"chunk":{"type":"finish","reason":{"kind":"error","failure":{"message":${JSON.stringify(message)},"code":${JSON.stringify(code)}}}}}}`;
const TURN_END = (seq: number, reason: unknown) =>
  `{"type":"turn/end","seq":${seq},"time":${seq + 1},"data":{"turn":1,"reason":${JSON.stringify(reason)}}}`;

test('dshsessions: turn/end reason=error 折叠为节点自报错误行（模型不可达/鉴权失败的原文出处）', () => {
  const msg = '401: {"code":"401","message":"令牌已过期或验证不正确"}';
  const rows = foldChatRows(parseSessionLog([
    HEADER,
    USER(0, '开工'),
    FINISH_ERROR(1, msg, 'AUTH'), // 同回合的收尾错误：由 turn/end 取代，不重复成行
    TURN_END(2, { kind: 'error', error: { message: msg, code: 'AUTH' } }),
  ].join('\n')).events);
  strictEqual(rows.length, 2, 'user + error 两行（finish 错误与 turn/end 不重复）');
  const e = rows[1] as Extract<(typeof rows)[number], { kind: 'error' }>;
  strictEqual(e.kind, 'error');
  strictEqual(e.text, msg);
  strictEqual(e.code, 'AUTH');
});

test('dshsessions: 回合未收尾即死亡（无 turn/end）时以最后一次 finish 错误兜底', () => {
  const msg = 'DeepSeek API request failed: connect ECONNREFUSED';
  const rows = foldChatRows(parseSessionLog([
    HEADER,
    FINISH_ERROR(1, msg, 'TRANSPORT'),
  ].join('\n')).events);
  const e = rows[0] as Extract<(typeof rows)[number], { kind: 'error' }>;
  strictEqual(rows.length, 1);
  strictEqual(e.text, msg);
  strictEqual(e.code, 'TRANSPORT');
});

test('dshsessions: 重试后成功的瞬时错误不成行（turn/end completed 清挂起）', () => {
  const rows = foldChatRows(parseSessionLog([
    HEADER,
    FINISH_ERROR(1, 'RATE_LIMIT 瞬时失败', 'RATE_LIMIT'),
    TURN_END(2, { kind: 'completed' }),
    ASSISTANT(3, [{ type: 'text', text: '重试成功' }]),
  ].join('\n')).events);
  deepStrictEqual(rows.map((r) => r.kind), ['assistant']);
});

test('dshsessions: 回合以错误结束但档内无 message —— 诚实占位行，不假装有原文', () => {
  const rows = foldChatRows(parseSessionLog([HEADER, TURN_END(1, { kind: 'error', error: { code: 'UNKNOWN' } })].join('\n')).events);
  const e = rows[0] as Extract<(typeof rows)[number], { kind: 'error' }>;
  strictEqual(e.kind, 'error');
  ok(e.text.includes('未记录错误原文'));
  strictEqual(e.code, 'UNKNOWN');
});

test('dshsessions: aborted/interrupted 不是节点错误（主动取消/被中断由 runtime 归因，不冒充错误行）', () => {
  const rows = foldChatRows(parseSessionLog([
    HEADER,
    TURN_END(1, { kind: 'aborted', reason: { kind: 'hook', reason: 'node-protocol-cancel' } }),
    TURN_END(2, { kind: 'interrupted' }),
  ].join('\n')).events);
  strictEqual(rows.length, 0);
});

test('dshsessions: v4 多帧结果按不同来源的调用标识配对，审批不可用及 message.isError 均记失败', () => {
  const head = { type: 'session', version: 4, id: 's', createdAt: 0, delegationDepth: 0 };
  const events = [
    { type: 'tool/call', data: { callId: 'one', name: 'pwsh', arguments: 'private-key' } },
    { type: 'tool/call', data: { callId: 'two', name: 'pwsh' } },
    { type: 'approval/asked', data: { id: 'a', callId: 'two', toolName: 'pwsh' } },
    { type: 'approval/decided', data: { id: 'a', outcome: 'unavailable' } },
    { type: 'tool/result', data: { message: { source: { callId: 'two' }, isError: true } } },
    { type: 'tool/result', data: { message: { toolCallId: 'one', content: [{ type: 'text',
      text: 'Error: Windows ACL confinement does not support additional writable directories; private-path' }] },
      error: { code: 'SANDBOX_UNSUPPORTED_POLICY', name: 'SandboxUnsupportedPolicyError' } } },
  ];
  const frames = [head, ...events].map(e => zstdCompressSync(Buffer.from(JSON.stringify(e) + '\n')));
  const rows = foldChatRows(parseSessionLog(decodeZstdFrames(Buffer.concat(frames)).toString()).events);
  deepStrictEqual(rows.map(t => t.kind === 'tool' && [t.isError, t.diagnosis, t.errorCode, t.resultOrder]), [
    [true, 'acl-extra-root', 'SANDBOX_UNSUPPORTED_POLICY', 2], [true, 'approval-unavailable', undefined, 1],
  ]);
  ok(!JSON.stringify(rows).includes('private-'));
  const unavailable = foldChatRows(events.slice(1, 4))[0];
  ok(unavailable?.kind === 'tool' && unavailable.isError && unavailable.diagnosis === 'approval-unavailable');
  const [only] = foldChatRows([events[0], { type: 'tool/result', data: { message: { toolCallId: 'one', isError: true } } }]);
  ok(only?.kind === 'tool' && only.isError && !only.diagnosis);
});

test('dshsessions: 冲突标识、空标识及重复结果不能提供唯一关联，用户文本不提供策略证据', () => {
  for (const callId of ['', 'x']) {
    const call = { type: 'tool/call', data: { callId, name: 'pwsh' } };
    const result = { type: 'tool/result', data: { message: { toolCallId: callId }, error: { code: 'SANDBOX_UNSUPPORTED_POLICY' } } };
    for (const sequence of [[call, result, result], [call, call, result], [call, { ...result, data: {
      ...result.data, message: { toolCallId: callId, source: { callId: 'other' } },
    } }]]) {
      ok(!foldChatRows(sequence).some(r => r.kind === 'tool' && r.resultOrder !== undefined));
    }
  }
  const rows = foldChatRows([{ type: 'user/message', data: { content: [{ type: 'text', text: 'SANDBOX_UNSUPPORTED_POLICY' }] } }]);
  deepStrictEqual(rows.map(r => r.kind), ['user']);
});
