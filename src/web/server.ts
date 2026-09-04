/**
 * web 用户面 server（v6 M19，design §18 / ADR-011 决策 1–2）：
 * 界面层非机制层——零新事件类型、零新状态、六项资产不动。
 * 读面 = EventLog/fold/git 纯函数复用（与 status/report 同一数据路径）；
 * 动作面 = spawn CLI 子进程；实时性 = SSE 增量尾读 + 客户端 refetch。
 * 仅绑定 127.0.0.1（本机单用户，绑定边界即安全边界）。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { defaultHome } from '../repo/project.ts';
import { artifactsRef } from '../repo/refs.ts';
import { gitBuffer } from '../repo/git.ts';
import { lsArtifacts } from '../repo/artifacts/materialize.ts';
import { EventLog } from '../events/log.ts';
import { fold } from '../events/fold.ts';
import { parseGraph } from '../graph/schema.ts';
import { builtinGraphDir, resolveBuiltinGraphFile } from '../graph/builtin.ts';
import { loadRegistry } from '../nodespec/registry.ts';
import { packageRoot } from '../pkgroot.ts';
import { fmtTokens } from '../scheduler/nodeevents.ts';
import { spawnCli } from './spawn.ts';
import { EventTail } from './tail.ts';

const HOST = '127.0.0.1';

/** URL 路径分量防注入：slug/runId/制品路径不接受遍历与绝对路径 */
function safeSegment(seg: string): boolean {
  return seg.length > 0 && !seg.startsWith('.') && !seg.startsWith('/') && !seg.includes('..');
}

function jsonResponse(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(text);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

/** run 摘要（对齐 cmdStatus 列表行语义：状态/完成数/门禁/孤儿/任务截断） */
interface RunSummary {
  run: string;
  graph: string;
  status: string;
  done: number;
  total: number;
  awaitingGate: boolean;
  orphans: number;
  task: string | null;
}

function summarize(runId: string, state: ReturnType<typeof fold>): RunSummary {
  const phases = [...state.insts.values()].map((s) => s.phase);
  const done = phases.filter((p) => p === 'succeeded' || p === 'failed').length;
  const awaitingGate =
    state.gates.length > 0 &&
    state.terminal === null &&
    ![...state.insts.values()].some((s) => s.phase === 'running');
  return {
    run: runId,
    graph: state.run?.graph ?? '?',
    status: state.terminal?.status ?? state.run?.status ?? '?',
    done,
    total: state.insts.size,
    awaitingGate,
    orphans: state.orphans.length,
    task: state.run?.task ?? null,
  };
}

function projectRoot(home: string, slug: string): string {
  return join(home, 'projects', slug);
}

function eventsDirOf(home: string, slug: string): string {
  return join(projectRoot(home, slug), 'events');
}

function listRuns(home: string, slug: string, limit: number): RunSummary[] {
  const dir = eventsDirOf(home, slug);
  if (!existsSync(dir)) return [];
  const out: RunSummary[] = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort().reverse()) {
    const id = f.slice(0, -'.jsonl'.length);
    out.push(summarize(id, fold(new EventLog(join(dir, f)).readAll())));
    if (out.length >= limit) break;
  }
  return out;
}

function loadRun(home: string, slug: string, runId: string) {
  const file = join(eventsDirOf(home, slug), `${runId}.jsonl`);
  if (!existsSync(file)) return null;
  return { file, events: new EventLog(file).readAll() };
}

/** composer 决策记录（readDecision 同型，读侧容忍缺失/坏 JSON） */
function readArtifactJson(repoDir: string, ref: string, path: string): Promise<unknown | null> {
  return gitBuffer(['show', `${ref}:${path}`], { gitDir: repoDir })
    .then((buf) => JSON.parse(new TextDecoder().decode(buf)) as unknown)
    .catch(() => null);
}

/** run 执行图数据三形态（ADR-011 决策 6）：采纳图制品 → 内置图按 id → 诚实降级（实现内联于 graph 路由分支） */

export interface WebServerHandle {
  server: Server;
  port: number;
  close: () => void;
}

export function startWebServer(opts: {
  home?: string;
  presetsDir?: string;
  port?: number;
}): Promise<WebServerHandle> {
  const home = opts.home ?? defaultHome();
  const presetsDir = opts.presetsDir;
  const sseTimers = new Set<ReturnType<typeof setInterval>>();

  const server = createServer((req, res) => {
    void handle(req, res).catch((e: Error) => {
      jsonResponse(res, 500, { error: e.message });
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${HOST}`);
    const parts = url.pathname.split('/').filter((p) => p.length > 0);

    if (parts[0] !== 'api') return serveStatic(url.pathname, res);

    // /api/projects
    if (req.method === 'GET' && parts.length === 2 && parts[1] === 'projects') {
      const projectsDir = join(home, 'projects');
      const projects: { slug: string; runs: RunSummary[] }[] = [];
      if (existsSync(projectsDir)) {
        for (const slug of readdirSync(projectsDir).sort()) {
          if (!safeSegment(slug)) continue;
          if (!existsSync(join(projectsDir, slug, 'repo.git'))) continue;
          projects.push({ slug, runs: listRuns(home, slug, 50) });
        }
      }
      return jsonResponse(res, 200, { home, projects });
    }

    // /api/graphs 与 /api/presets（构图/发起的选单数据）
    if (req.method === 'GET' && parts.length === 2 && parts[1] === 'graphs') {
      const graphs: { id: string; nodes: number }[] = [];
      try {
        for (const f of readdirSync(builtinGraphDir()).filter((f) => f.endsWith('.yml')).sort()) {
          try {
            const doc = parseGraph(readFileSync(join(builtinGraphDir(), f), 'utf8'));
            graphs.push({ id: `${doc.name}@${doc.version}`, nodes: Object.keys(doc.nodes).length });
          } catch {
            // 目录内坏文件不影响清单其余条目
          }
        }
      } catch {
        // graphs 目录不存在：空清单
      }
      return jsonResponse(res, 200, { graphs });
    }
    if (req.method === 'GET' && parts.length === 2 && parts[1] === 'presets') {
      const registry = loadRegistry(presetsDir ?? join(home, 'presets'));
      const presets = [...registry.specs.values()].map((s) => ({
        id: s.id,
        version: s.version,
        consumes: s.consumes,
        produces: s.produces,
        budget: s.budget,
        environment: s.environment,
      }));
      return jsonResponse(res, 200, { dir: registry.dir, presets });
    }

    // /api/projects/:slug/...
    if (parts.length >= 4 && parts[1] === 'projects') {
      const slug = parts[2]!;
      const repoDir = join(projectRoot(home, slug), 'repo.git');
      if (!safeSegment(slug) || !existsSync(repoDir)) {
        return jsonResponse(res, 404, { error: `project '${slug}' not found` });
      }

      // GET /api/projects/:slug/runs
      if (req.method === 'GET' && parts[3] === 'runs' && parts.length === 4) {
        return jsonResponse(res, 200, { slug, runs: listRuns(home, slug, 200) });
      }

      // POST /api/projects/:slug/runs —— spawn CLI run（run id 由列表刷新发现）
      if (req.method === 'POST' && parts[3] === 'runs' && parts.length === 4) {
        const body = await readBody(req);
        if (body === null || typeof body !== 'object') {
          return jsonResponse(res, 400, { error: 'body must be JSON' });
        }
        const b = body as Record<string, unknown>;
        const task = typeof b.task === 'string' ? b.task.trim() : '';
        if (task.length === 0) return jsonResponse(res, 400, { error: 'task required' });
        const args = ['run', '--project', slug, '--task', task, '--home', home];
        if (typeof b.graph === 'string' && b.graph.length > 0) args.push('--graph', b.graph);
        if (b.fake === true) args.push('--fake');
        if (typeof b.budget === 'number' && Number.isInteger(b.budget) && b.budget > 0) {
          args.push('--budget', String(b.budget));
        }
        if (typeof b.inject === 'string' && b.inject.length > 0) args.push('--inject', b.inject);
        if (typeof b.jobs === 'number' && Number.isInteger(b.jobs) && b.jobs > 0) {
          args.push('--jobs', String(b.jobs));
        }
        if (presetsDir !== undefined) args.push('--presets', presetsDir);
        const pid = spawnCli(args);
        return jsonResponse(res, 202, { ok: true, pid });
      }

      // /api/projects/:slug/runs/:id/...
      if (parts[3] === 'runs' && parts.length >= 5) {
        const runId = parts[4]!;
        if (!safeSegment(runId)) return jsonResponse(res, 404, { error: `run '${runId}' not found` });
        const loaded = loadRun(home, slug, runId);
        if (loaded === null) {
          return jsonResponse(res, 404, { error: `no event log for run '${runId}'` });
        }
        const state = fold(loaded.events);

        // GET /runs/:id —— 详情 JSON（fold 全量 + token 合计 + 决策记录）
        if (req.method === 'GET' && parts.length === 5) {
          const ref = artifactsRef(runId);
          const decision = state.adopted
            ? await readArtifactJson(repoDir, ref, `${state.adopted.inst}/routing-decision.json`)
            : null;
          const t0 = loaded.events.length > 0 ? new Date(loaded.events[0]!.t).getTime() : 0;
          const t1 =
            loaded.events.length > 0
              ? new Date(loaded.events[loaded.events.length - 1]!.t).getTime()
              : 0;
          const usageInsts = [...state.insts.values()].filter((s) => s.usage);
          const sum: Record<string, number> = {};
          for (const s of usageInsts) {
            for (const [k, v] of Object.entries(s.usage!.tokens)) sum[k] = (sum[k] ?? 0) + v;
          }
          return jsonResponse(res, 200, {
            summary: summarize(runId, state),
            run: state.run,
            adopted: state.adopted,
            decision,
            gates: state.gates,
            routes: state.routes,
            orphans: state.orphans,
            terminal: state.terminal,
            durationS: t1 - t0 > 0 ? Math.round((t1 - t0) / 1000) : 0,
            tokens: { total: fmtTokens(sum), covered: usageInsts.length, of: state.insts.size },
            insts: [...state.insts.entries()].map(([inst, s]) => ({
              inst,
              node: s.node,
              attempt: s.attempt,
              ...(s.slot !== undefined ? { slot: s.slot } : {}),
              phase: s.phase,
              ...(s.worktree ? { branch: s.worktree.branch } : {}),
              ...(s.usage ? { usage: fmtTokens(s.usage.tokens) } : {}),
              ...(s.failedKind ? { failedKind: s.failedKind } : {}),
              ...(s.exitReason ? { exitReason: s.exitReason } : {}),
            })),
          });
        }

        // GET /runs/:id/graph —— 图数据三形态
        if (req.method === 'GET' && parts[5] === 'graph' && parts.length === 6) {
          const graphId = state.run?.graph ?? '?';
          if (state.adopted) {
            const text = await gitBuffer(
              ['show', `${artifactsRef(runId)}:${state.adopted.path}`],
              { gitDir: repoDir },
            )
              .then((buf) => new TextDecoder().decode(buf))
              .catch(() => null);
            if (text !== null) {
              try {
                return jsonResponse(res, 200, {
                  available: true,
                  source: 'adopted',
                  graphId,
                  graph: parseGraph(text),
                });
              } catch {
                // 理论不可达（run 时已过同一验证）；降级继续
              }
            }
          }
          try {
            const file = resolveBuiltinGraphFile(graphId);
            return jsonResponse(res, 200, {
              available: true,
              source: 'builtin',
              graphId,
              graph: parseGraph(readFileSync(file, 'utf8')),
            });
          } catch {
            return jsonResponse(res, 200, {
              available: false,
              graphId,
              reason:
                '图内容不是 run 持久物（显式路径图仅 graph id 入日志）——注册图（M20）后按 id 可取',
            });
          }
        }

        // GET /runs/:id/events —— SSE：全量重放 + 增量尾推 + 心跳；断连清理
        if (req.method === 'GET' && parts[5] === 'events' && parts.length === 6) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          const send = (line: string): void => {
            res.write(`data: ${line}\n\n`);
          };
          const tail = new EventTail(loaded.file);
          for (const line of tail.poll()) send(line);
          const dataTimer = setInterval(() => {
            for (const line of tail.poll()) send(line);
          }, 300);
          const beatTimer = setInterval(() => {
            res.write(': ping\n\n');
          }, 15_000);
          sseTimers.add(dataTimer);
          sseTimers.add(beatTimer);
          req.on('close', () => {
            clearInterval(dataTimer);
            clearInterval(beatTimer);
            sseTimers.delete(dataTimer);
            sseTimers.delete(beatTimer);
          });
          return;
        }

        // GET /runs/:id/artifacts[/path] —— 制品树 + 溯源 / 内容
        if (req.method === 'GET' && (parts[5] === 'artifacts' || parts[5] === 'artifacts%2F')) {
          const ref = artifactsRef(runId);
          const items = await lsArtifacts(repoDir, ref).catch(() => []);
          if (parts.length === 6) {
            const metas: Record<string, unknown> = {};
            for (const it of items) {
              if (it.path.startsWith('.meta/')) continue;
              const inst = it.path.split('/')[0]!;
              if (metas[inst] === undefined) {
                metas[inst] = await readArtifactJson(repoDir, ref, `.meta/${inst}.json`);
              }
            }
            return jsonResponse(res, 200, { ref, items, metas });
          }
          const sub = decodeURIComponent(parts.slice(6).join('/'));
          if (
            !safeSegment(sub) ||
            sub.includes('\\') ||
            !items.some((it) => it.path === sub && it.type === 'blob')
          ) {
            return jsonResponse(res, 404, { error: `no artifact '${sub}'` });
          }
          const buf = await gitBuffer(['show', `${ref}:${sub}`], { gitDir: repoDir });
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          return void res.end(buf);
        }

        // POST /runs/:id/confirm | /resume —— spawn CLI（fake 身份跟随由 CLI 处理）
        if (req.method === 'POST' && parts.length === 6 && (parts[5] === 'confirm' || parts[5] === 'resume')) {
          const body = await readBody(req);
          const b = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};
          const args = [parts[5]!, '--project', slug, '--run', runId, '--home', home];
          if (parts[5] === 'confirm' && b.abort === true) args.push('--abort');
          if (presetsDir !== undefined) args.push('--presets', presetsDir);
          const pid = spawnCli(args);
          return jsonResponse(res, 202, { ok: true, pid });
        }
      }
    }

    return jsonResponse(res, 404, { error: `no route: ${req.method} ${url.pathname}` });
  }

  /** 前端静态资产：<pkgroot>/dist/web（刀 2/3 落地）；未构建返回提示页，API 照常 */
  function serveStatic(pathname: string, res: ServerResponse): void {
    const webDir = join(packageRoot(), 'dist', 'web');
    const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
    const file = join(webDir, rel);
    const types: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
    };
    if (
      existsSync(webDir) &&
      safeSegment(rel.replace(/\\/g, '/')) &&
      !rel.includes('\\') &&
      existsSync(file) &&
      statSync(file).isFile()
    ) {
      const ext = file.slice(file.lastIndexOf('.'));
      res.writeHead(200, { 'Content-Type': types[ext] ?? 'application/octet-stream' });
      res.end(readFileSync(file));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><meta charset="utf-8"><title>dsh-orchestra</title>' +
        '<body style="font-family: system-ui; padding: 2rem"><h1>dsh-orchestra web</h1>' +
        '<p>前端未构建（dist/web 不存在）——API 正常：/api/projects。' +
        '构建：<code>npm run build</code>（M19 刀 2 落地前端资产）。</p></body>',
    );
  }

  return new Promise((resolve) => {
    server.listen(opts.port ?? 8787, HOST, () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr !== null ? addr.port : (opts.port ?? 8787);
      resolve({
        server,
        port,
        close: () => {
          for (const t of sseTimers) clearInterval(t);
          sseTimers.clear();
          server.close();
        },
      });
    });
  });
}

export { summarize };
