import { DSH_INSTALL } from '../../nodespec/dsh-policy.ts';
import type { LaunchCheck } from '../launch-check.ts';
import type { RuntimeId } from '../../nodespec/runtime.ts';
import { api, LaunchBlocked, type PostRunBody } from './api.ts';
import { el, runtimeLabel } from './util.ts';
import { inputVisionSummary } from '../input-vision-summary.ts';

type Step = string | { command: string };
type Guide = { title: string; steps: Step[] };

const install = { command: DSH_INSTALL };
const installCodex = { command: 'npm install -g @openai/codex' };
const loginCodex = { command: 'codex login' };
const installAgy = { command: 'curl -fsSL https://antigravity.google/install.sh | bash' };
const loginAgy = { command: 'agy login' };
const sync = { command: 'lura doctor --fix' };
const doctor = { command: 'lura doctor' };
const openModels: Step[] = [
  '在本机终端运行以下命令，打开终端显示的网址，进入模型设置。',
  { command: 'dsh web' },
];
export const credentialSteps: Step[] = [
  ...openModels,
  '选择要用的模型服务，登录或保存该服务的 API 密钥。不要把密钥粘贴到任务里。',
  '如果用环境变量提供密钥，请确认启动网页服务的终端已设置对应变量。更改变量后，从新环境重启服务。',
];
export const syncSteps: Step[] = [
  '如果改过第三方模型设置，在终端同步到任务节点。同名服务的配置会被更新。',
  sync,
];

export function launchGuide(check: LaunchCheck | null): Guide | null {
  if (!check) {
    return { title: '暂时无法检查运行环境。可以重试，也可以直接提交。', steps: [] };
  }
  const b = check.block;
  if (!b) {
    const w = check.warnings;
    const steps: Step[] = [];
    const keys = w.includes('credentials-unconfirmed');
    const legacy = w.includes('legacy-settings');
    const elsewhere = w.includes('config-elsewhere');
    const codexAuth = w.includes('codex-auth-unconfirmed');
    const agyAuth = w.includes('agy-auth-unconfirmed');
    if (keys) steps.push('未找到本地凭据文件。如果已通过环境变量提供密钥，可以直接发起。');
    if (legacy) steps.push('新版 dsh 不再使用旧配置，请确认要用的模型。');
    if (elsewhere) steps.push('第三方模型配置可能尚未同步。不使用第三方模型可跳过同步。');
    if (keys) steps.push(...credentialSteps);
    else if (legacy || elsewhere) steps.push(...openModels);
    if (legacy || elsewhere) steps.push(...syncSteps);
    if (w.includes('version-unknown')) {
      if (check.runtime === 'codex') steps.push('找到了 Codex 命令行工具，但无法确认版本。Codex 没有钉死的版本窗口，可以继续发起；若发起失败，请升级 Codex CLI 后重启网页服务。');
      else if (check.runtime === 'agy') steps.push('找到了 Antigravity 命令行工具，但无法确认版本。Antigravity 没有钉死的版本窗口，可以继续发起；若发起失败，请升级 Antigravity CLI 后重启网页服务。');
      else steps.push('找到了 dsh，但无法确认版本。', '请在终端安装已核验的版本：', install);
    }
    if (codexAuth) steps.push('未确认 Codex 登录状态。已用 ChatGPT 或 API 密钥登录的话可以直接发起；尚未登录请在本机终端运行：', loginCodex);
    if (agyAuth) steps.push('未确认 Antigravity 登录状态。已完成 Google 账号登录的话可以直接发起；尚未登录请在本机终端运行：', loginAgy);
    const title = steps.shift();
    return typeof title === 'string' ? { title, steps } : null;
  }
  switch (b.kind) {
    case 'parameters':
      return { title: b.message, steps: [] };
    case 'dsh-version-unconfirmed':
      return { title: '无法核实 dsh 版本或依赖。请安装已核验的版本。', steps: [install, doctor] };
    case 'dsh-missing':
      return { title: '找不到 dsh，当前运行时暂时无法启动。', steps: [
        '在本机终端安装 dsh。如果已经安装，请确认启动网页服务的终端可以运行 dsh。', install,
        '如果安装后仍找不到，请用能运行 dsh 的终端重启网页服务。',
        '如果本机已安装 Codex CLI，也可以把运行时切到 Codex 继续发起（或切到 Antigravity；图工坊只支持 dsh）。',
      ] };
    case 'version-unsupported':
      return { title: `dsh ${b.version} 未通过宿主或 Zod 依赖检查。`, steps: [
        '在本机终端升级 dsh：', install, '如果版本没有变化，在终端查看实际使用的安装位置：', doctor,
      ] };
    case 'runtime-missing':
      if (b.runtime === 'agy') {
        return { title: '找不到 Antigravity 命令行工具，暂时无法用该运行时发起。', steps: [
          '在本机终端安装 Antigravity CLI（macOS / Linux 可直接运行下方命令；Windows 请见 antigravity.google 官方安装指引）。已经安装的话，请确认启动网页服务的终端能运行 agy，然后重启网页服务。',
          installAgy,
          '如果本机装有 dsh 或 Codex，也可以切换运行时继续发起。',
        ] };
      }
      return { title: `找不到 ${b.runtime === 'codex' ? 'Codex 命令行工具' : '节点运行时'}，暂时无法用该运行时发起。`, steps: [
        '在本机终端安装 Codex CLI。已经安装的话，请确认启动网页服务的终端能运行 codex，然后重启网页服务。',
        installCodex,
        '如果本机装有 dsh，也可以把运行时切回 dsh 继续发起（或切到 Antigravity）。',
      ] };
    case 'graph-unavailable':
      return { title: '无法读取所选流程。', steps: ['请从图库重新选择流程，或检查该流程是否已删除、重名或文件损坏。'] };
    case 'registry-unreadable':
      return { title: '无法加载节点模板。', steps: [
        '请检查模板目录的读取权限。每个模板子目录都需要有效的 node-spec.yml，名称要和目录一致。',
        '内置模板随 Lura 一起安装、不需要单独装入；报错多半来自模板目录里你自己放入的模板，按提示修好或删掉它。',
      ] };
    default: {
      const title = b.kind === 'preset-version' ? `流程需要其他版本的模板：${b.preset}。`
        : b.kind === 'patch-missing' ? `模板 ${b.preset} 缺少运行文件。` : `流程缺少模板 ${b.preset}。`;
      // ADR-036：内置模板随包永远在场且完整——版本不符、或报错的是用户目录里的定制/自定义模板，
      // 都不是「没安装」；只有随包模板自身坏形才指向重装 Lura
      if (b.kind === 'preset-version' || !b.bundled) {
        return { title, steps: [
          b.kind === 'preset-version'
            ? '请选择与现有模板版本匹配的流程，或在模板目录放入该版本的模板（node-spec.yml 与 node.patch.yml）。'
            : b.kind === 'preset-missing'
              ? '内置模板随 Lura 一起安装、不会缺失；缺的是你自己放入的模板：把它放回模板目录（node-spec.yml 与 node.patch.yml 齐全），或换一个流程。'
              : '这是模板目录里你自己放入的模板：补齐它的 node-spec.yml 和 node.patch.yml；若它与内置模板同名，删掉该副本或运行 lura presets install --reset-official 即可回到内置版本（原副本移进 .retired 保留）。',
          check.customPresets ? '网页服务指定了模板目录。请检查该目录，或去掉 --presets 后重新启动。'
            : '如果是自定义模板，请向流程作者获取对应版本。',
        ] };
      }
      return { title, steps: [
        '内置模板随 Lura 安装包分发，正常不会缺失或损坏。重新安装 Lura 后重启网页服务。',
        { command: 'npm install -g @lihangcz/lura@latest' },
      ] };
    }
  }
}

function commandRow(command: string): HTMLElement {
  const copy = el('button', { type: 'button', 'aria-label': '复制命令 ' + command }, ['复制']);
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(command);
      copy.textContent = '已复制';
    } catch {
      copy.textContent = '请手动复制';
    }
  });
  return el('div', { class: 'setupCommand' }, [el('code', {}, [command]), copy]);
}

export function setupDetails(label: string, steps: Step[], check?: LaunchCheck): HTMLDetailsElement {
  const details = el('details', { class: 'setupDetails' }, [
    el('summary', {}, [label]),
    ...steps.map(s => typeof s === 'string' ? el('p', {}, [s]) : commandRow(s.command)),
  ]);
  if (check?.block && ('preset' in check.block || check.block.kind === 'registry-unreadable')) {
    if (check.customPresets) details.append(el('p', {}, ['模板目录：', el('code', {}, [check.customPresets])]));
    else if (check.customHome) details.append(el('p', {}, ['编排目录：', el('code', {}, [check.customHome])]));
  }
  // DSH_HOME 提示只对 dsh 运行时有意义（codex / agy 运行时的工作目录与会话不经 dsh profile）
  if (check?.customDshHome && check.runtime === 'dsh' && (check.runtimes?.includes('dsh') ?? true) && (!check.block || 'preset' in check.block)) {
    details.append(el('p', {}, ['终端须使用相同的 DSH_HOME：', el('code', {}, [check.customDshHome])]));
  }
  return details;
}

export function launchNotice(opts: { update: () => void; refresh?: () => void; studio?: boolean; runtime?: () => RuntimeId; images?: () => boolean; overrides?: () => Pick<PostRunBody, 'nodeRuntimes' | 'nodeModels'> }) {
  const node = el('div', { class: 'launchNotice', 'aria-live': 'polite' });
  let generation = 0;
  let graph = '';
  let blocked = false;
  let pending = false;
  let images = false;

  function show(check: LaunchCheck | null, manual: boolean): void {
    pending = false;
    blocked = !!check?.block || (images && check?.inputVision?.imageDelivery === 'blocked');
    opts.update();
    node.replaceChildren();
    node.classList.toggle('isBlock', blocked);
    if (images && check?.inputVision) {
      const summary = inputVisionSummary(check.inputVision);
      if (summary !== '') node.append(el('div', { class: 'setupLine inputVisionNote' }, [summary]));
    }
    const checks = Object.entries(check?.runtimeChecks ?? {}).map(([id, result]) => ({
      ...check!, runtime: id as RuntimeId, block: result.block, warnings: result.warnings, nodes: result.nodes,
    }));
    const primary = checks.some(scoped => scoped.block !== undefined && scoped.block.kind === check?.block?.kind);
    const guides = checks.length === 0
      ? [{ check, guide: launchGuide(check), label: '' }]
      : [
        ...(!primary && check?.block ? [{ check, guide: launchGuide(check), label: '' }] : []),
        ...checks.map(scoped => ({
          check: scoped,
          guide: launchGuide(scoped),
          label: checks.length > 1 || scoped.runtime !== check?.runtime
            ? `${runtimeLabel(scoped.runtime)}${scoped.nodes.length ? `（${scoped.nodes.join('、')}）` : ''} · `
            : '',
        })),
      ];
    for (const modelWarning of check?.modelWarnings ?? []) {
      node.append(el('div', { class: 'setupLine inputVisionNote' }, [modelWarning]));
    }
    for (const [index, item] of guides.filter(item => item.guide !== null).entries()) {
      const { guide } = item;
      if (!guide) continue;
      node.append(el('div', { class: 'setupLine' }, [item.label + guide.title, ...(index === 0 ? [retryButton()] : [])]));
      if (item.check && guide.steps.length > 0) {
        const details = setupDetails(item.check.block ? '如何解决' : '查看配置方法', guide.steps, item.check);
        details.open = manual && item.check.block !== undefined;
        node.append(details);
      }
    }
    if (node.childElementCount > 0 && !node.querySelector('.setupRetry')) node.append(retryButton());
  }

  function retryButton(): HTMLButtonElement {
    const retry = el('button', { type: 'button', class: 'setupRetry' }, ['重新检查']);
    retry.addEventListener('click', () => void inspect(graph, true));
    return retry;
  }

  async function inspect(id: string, manual = false): Promise<void> {
    graph = id;
    images = opts.images?.() === true;
    const request = ++generation;
    pending = true;
    opts.update();
    node.replaceChildren(...(manual ? ['正在检查…'] : []));
    const slow = setTimeout(() => {
      if (request === generation && !manual) node.replaceChildren('正在检查运行环境…');
    }, 500);
    let check: LaunchCheck | null;
    try {
      check = await api.launchCheck(id, opts.studio, opts.runtime?.(), images, opts.overrides?.());
    } catch (error) {
      check = error instanceof LaunchBlocked ? error.check : null;
    } finally {
      clearTimeout(slow);
    }
    if (request !== generation) return;
    if (manual) opts.refresh?.();
    show(check, manual);
  }

  return {
    node, inspect,
    disabled: () => pending || blocked,
    handle(error: Error): boolean {
      if (!(error instanceof LaunchBlocked)) return false;
      ++generation;
      show(error.check, true);
      node.scrollIntoView({ block: 'nearest' });
      return true;
    },
    dispose: () => { ++generation; },
  };
}
