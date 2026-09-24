/**
 * 添加项目（工作区浏览器项目接入；结构与 dsh web 添加工作区同构——WorkspacePicker +
 * DirectoryBrowser：标题 + 位置行（盘符）+ 路径面包屑 + 目录行（选中出右列子目录预览）+ 底部确认）：
 * 「＋ 添加项目」→ 目录浏览器 → 选中 git 仓库目录后确认 → server spawn CLI init
 * （动作面纪律）自动初始化 → 项目出现在侧栏项目组。
 * 双形态（ADR-021）：「本地目录」= 目录浏览器；「Git URL」= 手填远程地址 → 同一 spawn init，
 * 判定执法在服务端 classifySource 单一咽喉（白名单 / 拒内嵌凭据 / 拒横杠主机），前端零重复判定。
 * 交互：点左侧行 = 选中（右列列出其子目录）；点右侧行 = 下钻一层；双击左侧行 = 直接进入；
 * 点面包屑 = 回跳；点「位置」行的盘符 = 切到该磁盘根（Windows 多盘符，同原生选择目录框）；
 * 「显示隐藏文件夹」切换点开头目录；「添加」取选中目录、无选中取当前层。
 * 纯视图代码，零新机制：读面 /api/fs/list、动作面 POST /api/projects 均为 server 既有形态。
 */
import { api, type FsEntry, type FsListingResp, type FsVolume } from './api.ts';
import { el, errorBar } from './util.ts';
import { readArchivedSlugs, setProjectArchived } from './projectArchive.ts';
import { slugOfPath, slugOfUrl } from '../../slug.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** 小文件夹图标（单路径近似，currentColor 染色；装饰性，标题语义由文本承担） */
const FOLDER_ICON_D =
  'M1.75 4.35c0-.69.56-1.25 1.25-1.25h3.18c.3 0 .59.12.8.34l1.03 1.08h5.74c.69 0 1.25.56 1.25 1.25v5.9c0 .69-.56 1.25-1.25 1.25H3c-.69 0-1.25-.56-1.25-1.25z';

function folderIcon(): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', FOLDER_ICON_D);
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
}

/** 面包屑一员：`nav:false` = 纯定位标签（无对应可列目录，如 Windows「此电脑」） */
export interface Crumb {
  name: string;
  path: string;
  nav?: boolean;
}

/** 路径卷根：Windows 盘符（`D:\`）或 POSIX `/`；UNC/相对等不可解析形态 = null（调用方诚实降级为整串显示）。
 *  纯字符串处理（浏览器侧无 node:path），'/' 与 '\' 均按分隔符。 */
export function volumeRootOf(path: string): { kind: 'drive' | 'posix'; name: string; path: string } | null {
  const m = /^([A-Za-z]):[\\/]/.exec(path);
  if (m !== null) {
    const letter = m[1]!.toUpperCase();
    return { kind: 'drive', name: `${letter}:`, path: `${letter}:\\` };
  }
  if (path.startsWith('/')) return { kind: 'posix', name: '/', path: '/' };
  return null;
}

/** path 是否位于 base 之下（含 base 自身）——按分隔符边界判定，避免 `C:\a` 误配 `C:\ab` */
function within(base: string, path: string): boolean {
  if (base.length === 0) return false;
  if (path === base) return true;
  const b = base.replace(/[\/\\]+$/, '') || base;
  return path.length > b.length && path.startsWith(b) && (path[b.length] === '/' || path[b.length] === '\\');
}

/** 当前目录 → 面包屑链。两条来源：
 *  - 用户主目录内：沿用「主目录」锚点（浏览起点语义）；
 *  - 主目录外（另一盘符等）：从卷根起链——Windows 前置不可点的「此电脑」标签 + 盘符根，
 *    POSIX 从 `/` 起；卷根不可解析（UNC）防御性显示整串。 */
export function crumbsOf(path: string, home: string): Crumb[] {
  if (path === home) return [{ name: '主目录', path: home }];
  const base = home.replace(/[\/\\]+$/, '') || home;
  const vol = volumeRootOf(path);
  if (within(home, path) && vol !== null) {
    const sep = path[base.length] === '\\' ? '\\' : '/';
    const out: Crumb[] = [{ name: '主目录', path: base }];
    let cur = base;
    for (const seg of path.slice(base.length + 1).split(/[\/\\]/).filter((s) => s.length > 0)) {
      cur = `${cur}${sep}${seg}`;
      out.push({ name: seg, path: cur });
    }
    return out;
  }
  if (vol === null) return [{ name: path, path }]; // 防御：UNC 等不可解析路径直接显示整串
  const out: Crumb[] =
    vol.kind === 'drive'
      ? [
          { name: '此电脑', path: '', nav: false },
          { name: vol.name, path: vol.path },
        ]
      : [{ name: '/', path: '/' }];
  const sep = vol.kind === 'drive' ? '\\' : '/';
  let cur = vol.path;
  for (const seg of path.slice(vol.path.length).split(/[\/\\]/).filter((s) => s.length > 0)) {
    cur = cur.endsWith(sep) ? `${cur}${seg}` : `${cur}${sep}${seg}`;
    out.push({ name: seg, path: cur });
  }
  return out;
}

export interface AddProjectOptions {
  /** 初始化成功、弹层关闭后回调（侧栏借此立即刷新，不必等 5s 轮询） */
  onAdded?: () => void;
}

/** 「已添加/待恢复」判定产物（纯函数 dupStateOf 供 node:test 直测）：
 *  注册清单已含该目录同名 slug = 已添加（CLI init 本地源以目录名作 slug） */
export interface DupTarget {
  slug: string;
  /** 该 slug 处于归档偏好（web 视图态，localStorage）——确认动作应为「恢复」而非重复 init */
  archived: boolean;
}

/** 本地目录路径 → 项目 slug（单一定义：src/slug.ts，与 CLI init 同源；空输入 = ''） */
export function slugOfDir(path: string): string {
  return slugOfPath(path);
}

/** 目录是否已是注册项目 + 是否归档（纯函数：注册清单与归档集合由调用方传入；slug = 目录名） */
export function dupStateOf(
  registered: ReadonlySet<string>,
  archived: ReadonlySet<string>,
  path: string,
): DupTarget | null {
  return dupStateOfSlug(registered, archived, slugOfDir(path));
}

/** slug 是否已是注册项目 + 是否归档（两形态共用判定：目录名 / URL 尾段剥 .git） */
export function dupStateOfSlug(
  registered: ReadonlySet<string>,
  archived: ReadonlySet<string>,
  slug: string,
): DupTarget | null {
  return registered.has(slug) ? { slug, archived: archived.has(slug) } : null;
}

export function openAddProject(opts: AddProjectOptions = {}): void {
  document.querySelector('.apMask')?.remove();

  let alive = true;
  let busy = false;
  let loading = true;
  let error: string | null = null;
  let level: FsListingResp | null = null;
  let selected: FsEntry | null = null;
  let child: FsListingResp | null = null;
  let showHidden = false;
  /** 最新一次加载请求的序号：迟到的旧响应不得覆盖新视图 */
  let navSeq = 0;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  /** 已注册项目 slug 集（GET /api/projects 打开即拉；null = 未就绪——确认时先等到它再放行 spawn，
   *  避免对已添加目录重复 init 后落到 CLI 报错面） */
  let registered: Set<string> | null = null;
  let registeredLoading: Promise<void> | null = null;
  /** 表单形态（ADR-021）：dir = 目录浏览器（缺省）；url = Git URL 手填 */
  let mode: 'dir' | 'url' = 'dir';
  let urlText = '';

  const crumbBar = el('div', { class: 'apCrumb', role: 'navigation', 'aria-label': '目录路径' }, []);
  const drivesBar = el('div', { class: 'apDrives apDrivesEmpty', role: 'group', 'aria-label': '位置' }, []);
  /** 副标题里的盘符提示（无盘符平台留空——不承诺不存在的入口） */
  const subHint = el('span', { class: 'apDrivesHint' }, []);
  const panes = el('div', { class: 'apPanes' });
  const status = el('div', { class: 'apStatus' });
  const hiddenBtn = el('button', { type: 'button', class: 'apOpt', 'aria-pressed': 'false' }, ['显示隐藏文件夹']) as HTMLButtonElement;
  const cancelBtn = el('button', { type: 'button', class: 'apCancel' }, ['取消']) as HTMLButtonElement;
  const addBtn = el('button', { type: 'button', class: 'primary' }, ['添加']) as HTMLButtonElement;

  // 形态切换（ADR-021）：「本地目录」/「Git URL」双形态，同一确认动作面
  const dirModeBtn = el('button', { type: 'button', class: 'apModeBtn cur', role: 'tab', 'aria-selected': 'true' }, ['本地目录']);
  const urlModeBtn = el('button', { type: 'button', class: 'apModeBtn', role: 'tab', 'aria-selected': 'false' }, ['Git URL']);
  const modeBar = el('div', { class: 'apMode', role: 'tablist' }, [dirModeBtn, urlModeBtn]);
  const DIR_SUB = '选择本地 git 仓库目录——确认后自动初始化并注册为项目（名称取目录名，等价 CLI dsh-orchestra init <路径>）；标「git」的是仓库根。';
  const URL_SUB = '粘贴远程仓库地址——确认后克隆并注册为项目（名称取 URL 尾段剥 .git，等价 CLI dsh-orchestra init <url>，ADR-021）。';
  const subText = el('span', {}, [DIR_SUB]);
  const urlInput = el('input', {
    class: 'apUrlInput',
    type: 'text',
    placeholder: 'https://github.com/user/repo.git',
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-label': 'Git 仓库地址',
  }) as HTMLInputElement;
  const urlSlugLine = el('div', { class: 'apSlugLine' });
  const urlTrust = el('div', { class: 'apTrust' }, [
    '登记即信任：将从该地址克隆仓库作为交付基座，节点执行会运行其中的构建配置（安装/测试脚本）——仅添加信任来源。URL 源项目此后每次 run 启动都需连通该远程。',
  ]);
  const urlPane = el('div', { class: 'apUrlPane' }, [urlInput, urlSlugLine, urlTrust]);
  urlPane.style.display = 'none';

  function setMode(next: 'dir' | 'url'): void {
    if (busy || next === mode) return;
    mode = next;
    const dir = mode === 'dir';
    dirModeBtn.classList.toggle('cur', dir);
    urlModeBtn.classList.toggle('cur', !dir);
    dirModeBtn.setAttribute('aria-selected', String(dir));
    urlModeBtn.setAttribute('aria-selected', String(!dir));
    dirBody.style.display = dir ? '' : 'none';
    urlPane.style.display = dir ? 'none' : '';
    hiddenBtn.style.display = dir ? '' : 'none';
    subText.textContent = dir ? DIR_SUB : URL_SUB;
    error = null;
    if (dir) void load();
    else urlInput.focus();
    draw();
  }
  dirModeBtn.addEventListener('click', () => setMode('dir'));
  urlModeBtn.addEventListener('click', () => setMode('url'));
  urlInput.addEventListener('input', () => {
    if (busy) return;
    urlText = urlInput.value.trim();
    error = null;
    draw();
  });
  urlInput.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !busy && urlText.length > 0) {
      e.preventDefault();
      void confirmAdd();
    }
  });

  const stopPoll = (): void => {
    if (pollTimer !== undefined) {
      clearInterval(pollTimer);
      pollTimer = undefined;
    }
  };

  /** 关闭弹层（添加在途时只有成功路径可关——服务端 init 已 detached 在跑，取消关窗会造成「看似取消实则继续」） */
  const close = (force = false): void => {
    if (busy && !force) return;
    alive = false;
    stopPoll();
    mask.remove();
    window.removeEventListener('keydown', onKey);
  };

  async function load(path?: string): Promise<void> {
    if (!alive || busy) return;
    const seq = ++navSeq;
    loading = true;
    error = null;
    selected = null;
    child = null;
    draw();
    try {
      const listing = await api.fsList(path);
      if (!alive || seq !== navSeq) return;
      level = listing;
      loading = false;
    } catch (e) {
      if (!alive || seq !== navSeq) return;
      loading = false;
      error = (e as Error).message;
    }
    draw();
  }

  /** 左列行：选中并预览其子目录（右列）；失败 = 诚实报错并放弃选中 */
  async function selectEntry(entry: FsEntry): Promise<void> {
    if (!alive || busy) return;
    const seq = ++navSeq;
    loading = true;
    error = null;
    selected = entry;
    child = null;
    draw();
    try {
      const listing = await api.fsList(entry.path);
      if (!alive || seq !== navSeq) return;
      child = listing;
      loading = false;
    } catch (e) {
      if (!alive || seq !== navSeq) return;
      loading = false;
      error = `无法读取「${entry.name}」：${(e as Error).message}`;
      selected = null;
    }
    draw();
  }

  /** 右列行：下钻一层——右列成为左列，并选中该行预览其子目录 */
  function advance(entry: FsEntry): void {
    if (child === null || busy) return;
    level = child;
    child = null;
    selected = null;
    void selectEntry(entry);
  }

  /** 过滤隐藏 + 排序已由 server 完成；此处只做展示层过滤 */
  function visibleOf(listing: FsListingResp): FsEntry[] {
    return showHidden ? listing.entries : listing.entries.filter((e) => !e.hidden);
  }

  function row(entry: FsEntry, isSelected: boolean, pane: 'level' | 'child'): HTMLButtonElement {
    const b = el(
      'button',
      { type: 'button', class: `apRow${isSelected ? ' selected' : ''}`, title: entry.path },
      [folderIcon(), el('span', { class: 'apRowName' }, [entry.name])],
    ) as HTMLButtonElement;
    b.disabled = busy;
    if (entry.repo) b.append(el('span', { class: 'apRepo' }, ['git']));
    b.append(el('span', { class: 'apRowChev' }, ['›']));
    b.addEventListener('click', () => {
      if (pane === 'level') void selectEntry(entry);
      else advance(entry);
    });
    if (pane === 'level') {
      // 双击左列行 = 直接进入该目录（不必先选中再点右列）
      b.addEventListener('dblclick', () => {
        if (!busy) void load(entry.path);
      });
    }
    return b;
  }

  /** 「位置」行：主目录 + 可达盘符（Windows 多盘符；POSIX 无盘符 → 整行隐藏，行为与从前一致）。
   *  当前所在卷标 `.cur`，点其它盘符 = 切到该卷根（原生选择目录框的盘符行为）。 */
  function drawDrives(): void {
    drivesBar.replaceChildren();
    const drives: FsVolume[] = level?.drives ?? [];
    drivesBar.classList.toggle('apDrivesEmpty', drives.length === 0);
    subHint.textContent = drives.length === 0 ? '' : '「位置」行可切到其它磁盘（C:/D: 等），或直接回用户主目录。';
    if (drives.length === 0) return;
    const cur = level !== null ? volumeRootOf(level.path) : null;
    const home = level?.home ?? '';
    drivesBar.append(el('span', { class: 'apDrivesLabel' }, ['位置']));
    const chip = (name: string, path: string, active: boolean, title: string): void => {
      const b = el(
        'button',
        { type: 'button', class: `apDrive${active ? ' cur' : ''}`, title, 'aria-current': active ? 'true' : 'false' },
        [name],
      ) as HTMLButtonElement;
      b.disabled = busy;
      b.addEventListener('click', () => void load(path));
      drivesBar.append(b);
    };
    if (home.length > 0) {
      chip('主目录', home, within(home, level?.path ?? ''), home);
    }
    for (const d of drives) {
      const active = cur !== null && cur.kind === 'drive' && cur.path.toUpperCase() === d.path.toUpperCase();
      chip(d.name, d.path, active, d.path);
    }
  }

  function drawCrumb(): void {
    crumbBar.replaceChildren();
    if (level === null) return;
    const crumbs = crumbsOf(level.path, level.home);
    for (let i = 0; i < crumbs.length; i++) {
      if (i > 0) crumbBar.append(el('span', { class: 'apCrumbSep' }, ['›']));
      const c = crumbs[i]!;
      const isLast = i === crumbs.length - 1;
      const isTag = c.nav === false; // 纯定位标签（如「此电脑」）：无对应目录，不可点
      const btn = el('button', { type: 'button', class: `apCrumb${isLast ? ' cur' : ''}${isTag ? ' apCrumbTag' : ''}` }, [
        c.name,
      ]) as HTMLButtonElement;
      if (busy || isLast || isTag) btn.disabled = true;
      btn.title = c.path.length > 0 ? c.path : c.name;
      if (!isLast && !isTag) btn.addEventListener('click', () => void load(c.path));
      crumbBar.append(btn);
    }
  }

  function drawPanes(): void {
    panes.replaceChildren();
    if (level === null) {
      panes.append(el('div', { class: 'apPane' }, [el('div', { class: 'apWait' }, [loading ? '加载中…' : ''])]));
      return;
    }
    const entries = visibleOf(level);
    const colA = el('div', { class: 'apPane' });
    if (entries.length === 0) colA.append(el('div', { class: 'apWait' }, ['（空文件夹）']));
    else for (const e of entries) colA.append(row(e, selected !== null && selected.path === e.path, 'level'));
    if (level.truncated) colA.append(el('div', { class: 'apWait' }, ['（目录过大，仅显示开头部分）']));
    panes.append(colA);
    if (selected !== null) {
      panes.append(el('span', { class: 'apDivider' }, []));
      const colB = el('div', { class: 'apPane' });
      if (child !== null) {
        const childEntries = visibleOf(child);
        if (childEntries.length === 0) colB.append(el('div', { class: 'apWait' }, ['（空文件夹）']));
        else for (const e of childEntries) colB.append(row(e, false, 'child'));
        if (child.truncated) colB.append(el('div', { class: 'apWait' }, ['（目录过大，仅显示开头部分）']));
      } else {
        colB.append(el('div', { class: 'apWait' }, [loading ? '加载中…' : '']));
      }
      panes.append(colB);
    }
  }

  /** 拉一次已注册项目 slug 清单（判定「已添加」的权威面；失败置空集——走原 spawn 由 CLI 诚实拒绝兜底） */
  function loadRegistered(): Promise<void> {
    if (registered !== null) return Promise.resolve();
    if (registeredLoading === null) {
      registeredLoading = (async () => {
        try {
          const p = await api.projects();
          registered = new Set(p.projects.map((x) => x.slug));
        } catch {
          registered = new Set();
        }
      })();
    }
    return registeredLoading;
  }

  /** 目标目录是否已是注册项目：是则给出 slug 与归档态（注册清单未就绪恒 null，确认前先 loadRegistered） */
  function dupTargetOf(path: string): DupTarget | null {
    if (registered === null) return null;
    return dupStateOf(registered, readArchivedSlugs(), path);
  }

  /** 「已添加」说明文案（非错误：绿边说明条；归档态指向「恢复」动作） */
  function dupNote(d: DupTarget): string {
    return d.archived
      ? `项目「${d.slug}」之前已添加、目前处于已归档——点「恢复」直接放回项目列表，无需重新初始化。`
      : `项目「${d.slug}」已在项目列表——无需重复添加。`;
  }

  function drawStatus(dup: DupTarget | null): void {
    status.replaceChildren();
    if (error !== null) status.append(errorBar(error));
    else if (!busy && dup !== null) status.append(el('div', { class: 'apNote' }, [dupNote(dup)]));
    if (busy) status.append(el('div', { class: 'apBusy' }, ['正在初始化…（dsh-orchestra init 运行中，完成后自动刷新列表）']));
  }

  /** URL 形态主体：slug 预览行（空输入 = 前缀与命名规则提示） */
  function drawUrlPane(): void {
    urlSlugLine.replaceChildren();
    urlSlugLine.append(
      el('span', {}, [
        urlText.length === 0
          ? '支持 https:// 、git@ 、ssh:// 、file:// 前缀（服务端判定）；项目名取 URL 尾段（剥 .git）。'
          : `项目名：${slugOfUrl(urlText) || '（未识别）'}`,
      ]),
    );
  }

  function draw(): void {
    let dup: DupTarget | null = null;
    if (!busy) {
      if (mode === 'dir') {
        const target = selected !== null ? selected.path : level?.path;
        if (!loading && target !== undefined) dup = dupTargetOf(target);
      } else if (registered !== null && urlText.length > 0) {
        dup = dupStateOfSlug(registered, readArchivedSlugs(), slugOfUrl(urlText));
      }
    }
    if (mode === 'dir') {
      drawDrives();
      drawCrumb();
      drawPanes();
    } else {
      drawUrlPane();
    }
    drawStatus(dup);
    urlInput.disabled = busy;
    if (dup !== null && !busy) {
      // 已添加：不再给「添加」（未归档 = 告知即可，按钮禁用）；已归档 = 改「恢复」
      addBtn.disabled = !dup.archived;
      addBtn.textContent = dup.archived ? '恢复' : '已添加';
    } else {
      addBtn.disabled =
        mode === 'dir' ? busy || loading || level === null : busy || urlText.length === 0;
      if (busy) addBtn.textContent = '添加中…';
      else addBtn.textContent = '添加';
    }
    cancelBtn.disabled = busy;
    hiddenBtn.disabled = busy;
    hiddenBtn.setAttribute('aria-pressed', showHidden ? 'true' : 'false');
    hiddenBtn.textContent = showHidden ? '✓ 显示隐藏文件夹' : '显示隐藏文件夹';
  }

  hiddenBtn.addEventListener('click', () => {
    if (busy) return;
    showHidden = !showHidden;
    draw();
  });

  const fail = (msg: string): void => {
    if (!alive) return;
    busy = false;
    error = msg;
    draw();
  };

  /** 初始化子进程轮询：退出码 0 = 注册完成（关窗 + 回调刷新）；否则诚实报错给 CLI 输出首行 */
  function pollInit(pid: number): void {
    const started = Date.now();
    stopPoll();
    pollTimer = setInterval(() => {
      void (async () => {
        if (!alive) return;
        try {
          const rec = await api.spawnStatus(pid);
          if (!rec.exited) {
            if (Date.now() - started > 90_000) {
              stopPoll();
              fail('初始化超时——CLI 仍在后台继续，稍后刷新侧栏查看结果。');
            }
            return;
          }
          stopPoll();
          if (!alive) return;
          if (rec.code === 0) {
            busy = false;
            draw();
            const onDone = opts.onAdded;
            close(true);
            onDone?.();
            return;
          }
          const first = rec.output.trim().split('\n').find((l) => l.trim().length > 0);
          fail(first !== undefined && first.length > 0 ? first : `初始化失败（退出码 ${rec.code ?? '?'}）`);
        } catch (e) {
          stopPoll();
          fail(`初始化进程状态查询失败：${(e as Error).message}`);
        }
      })();
    }, 400);
  }

  /** 「已添加」短路：归档态恢复并关窗、未归档禁用告知——返回 true = 已处理（调用方终止） */
  async function settleDup(dup: DupTarget | null): Promise<boolean> {
    if (dup === null) return false;
    if (dup.archived) {
      // 已添加 + 已归档：确认 = 恢复（去掉归档偏好即回列表；不重跑 init——项目数据原样保留）
      setProjectArchived(dup.slug, false);
      const onDone = opts.onAdded;
      close(true);
      onDone?.();
    }
    // 未归档的已添加：确认按钮已禁用并标「已添加」，正常不可达——防御性直接返回即可
    return true;
  }

  async function confirmAdd(): Promise<void> {
    if (busy || !alive) return;
    if (mode === 'url') {
      if (urlText.length === 0 || loading) return;
      if (registered === null) await loadRegistered(); // 与目录形态同判：确认前以当前注册清单判「已添加」
      if (!alive) return;
      if (await settleDup(registered !== null ? dupStateOfSlug(registered, readArchivedSlugs(), slugOfUrl(urlText)) : null)) return;
      busy = true;
      error = null;
      draw();
      try {
        const { pid } = await api.addProject({ url: urlText });
        if (!alive) return;
        pollInit(pid);
      } catch (e) {
        if (!alive) return;
        fail((e as Error).message);
      }
      return;
    }
    const target = selected !== null ? selected.path : level?.path;
    if (loading || target === undefined) return;
    if (registered === null) await loadRegistered(); // 「已添加」按当前注册清单判定，判定完再放行 spawn
    if (!alive) return;
    if (await settleDup(dupTargetOf(target))) return;
    busy = true;
    error = null;
    draw();
    try {
      const { pid } = await api.addProject({ path: target });
      if (!alive) return;
      pollInit(pid);
    } catch (e) {
      if (!alive) return;
      fail((e as Error).message);
    }
  }

  addBtn.addEventListener('click', () => void confirmAdd());
  cancelBtn.addEventListener('click', () => close());

  // 目录形态主体（位置行 + 面包屑 + 双栏）整体包一层：URL 形态时隐藏
  const dirBody = el('div', { class: 'apDirBody' }, [drivesBar, crumbBar, panes]);
  const card = el(
    'div',
    { class: 'apCard', role: 'dialog', 'aria-label': '添加项目' },
    [
      el('h2', {}, ['添加项目']),
      modeBar,
      el('p', { class: 'apSub' }, [subText, subHint]),
      dirBody,
      urlPane,
      status,
      el('div', { class: 'apFoot' }, [hiddenBtn, el('span', { class: 'grow' }, []), cancelBtn, addBtn]),
    ],
  );
  const mask = el('div', { class: 'apMask' }, [card]);
  mask.addEventListener('click', (e) => {
    if (e.target === mask) close();
  });
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);
  document.body.append(mask);
  void load();
  void loadRegistered().then(() => {
    if (alive) draw(); // 注册清单就绪后重绘一次：选中目录若已注册立即呈现「已添加/恢复」，不必等下次交互
  });
}
