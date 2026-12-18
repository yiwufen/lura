import type { LaunchCheck } from '../launch-check.ts';
import { api, LaunchBlocked } from './api.ts';
import { el } from './util.ts';

type Step = string | { command: string };
type Guide = { title: string; steps: Step[] };

const install = { command: 'npm install -g @deepseek-ai/dsh@latest' };
const sync = { command: 'dsh-orchestra doctor --fix' };
const doctor = { command: 'dsh-orchestra doctor' };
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

export function launchGuide(check: LaunchCheck): Guide | null {
  const b = check.block;
  if (!b) {
    const w = check.warnings;
    const steps: Step[] = [];
    if (w.includes('git-default-limit') || w.includes('planned-git-limit')) {
      steps.push(w.includes('git-default-limit')
        ? '这项任务需要提交代码，但当前版本的 dsh 在 Windows 上默认不允许节点提交。'
        : '自动规划后，如果选中的流程需要提交代码，当前版本的 dsh 在 Windows 上可能不允许提交。');
      steps.push('默认的 Windows ACL 沙箱不支持 Git 提交所需的额外可写目录；纯文件输出不受此项限制。若你自定义过 dsh 的执行器，这条说明可能不适用。');
    }
    const keys = w.includes('credentials-unconfirmed');
    const legacy = w.includes('legacy-settings');
    const elsewhere = w.includes('config-elsewhere');
    if (keys) steps.push('未找到本地凭据文件。如果已通过环境变量提供密钥，可以直接发起。');
    if (legacy) steps.push('新版 dsh 不再使用旧配置，请确认要用的模型。');
    if (elsewhere) steps.push('第三方模型配置可能尚未同步。不使用第三方模型可跳过同步。');
    if (keys) steps.push(...credentialSteps);
    else if (legacy || elsewhere) steps.push(...openModels);
    if (legacy || elsewhere) steps.push(...syncSteps);
    if (w.includes('version-unknown')) steps.push('找到了 dsh，但无法确认版本。', '需要 dsh 0.2 或更高版本。若不确定，可在终端更新：', install);
    const title = steps.shift();
    return typeof title === 'string' ? { title, steps } : null;
  }
  switch (b.kind) {
    case 'dsh-missing':
      return { title: '找不到 dsh，暂时无法启动。', steps: [
        '在本机终端安装 dsh。如果已经安装，请确认启动网页服务的终端可以运行 dsh。', install,
        '如果安装后仍找不到，请用能运行 dsh 的终端重启网页服务。',
      ] };
    case 'version-unsupported':
      return { title: `dsh ${b.version} 版本过低，需要 0.2 或更高版本。`, steps: [
        '在本机终端升级 dsh：', install, '如果版本没有变化，在终端查看实际使用的安装位置：', doctor,
      ] };
    case 'graph-unavailable':
      return { title: '无法读取所选流程。', steps: ['请从图库重新选择流程，或检查该流程是否已删除、重名或文件损坏。'] };
    case 'registry-unreadable':
      return { title: '无法加载节点模板。', steps: [
        '请检查模板目录的读取权限。每个模板子目录都需要有效的 node-spec.yml，名称要和目录一致。',
        '若使用内置模板，请先备份本地修改，再按安装时的目录重新安装。',
      ] };
    default: {
      const title = b.kind === 'preset-version' ? `流程需要其他版本的模板：${b.preset}。`
        : b.kind === 'patch-missing' ? `模板 ${b.preset} 缺少运行文件。` : `流程缺少模板 ${b.preset}。`;
      if (check.customPresets || !b.bundled || b.kind === 'preset-version') {
        return { title, steps: [
          '请选择与现有模板匹配的流程，或在模板目录中补齐对应版本的 node-spec.yml 和 node.patch.yml。',
          check.customPresets ? '网页服务指定了模板目录。请检查该目录，或去掉 --presets 后重新启动。'
            : '如果是自定义模板，请向流程作者获取对应版本。',
        ] };
      }
      const cmd = 'dsh-orchestra presets install';
      return { title, steps: [
        '在本机终端安装内置模板。安装会替换同名模板，如有本地修改请先备份。',
        ...(check.customHome ? ['安装时指定启动网页服务所用的编排目录，将下方命令中的“编排目录”换成实际路径。',
          cmd + ' --home "编排目录"'] : [{ command: cmd }]),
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
  if (check?.customDshHome && (!check.block || 'preset' in check.block)) {
    details.append(el('p', {}, ['终端须使用相同的 DSH_HOME：', el('code', {}, [check.customDshHome])]));
  }
  return details;
}

export function launchNotice(opts: { update: () => void; refresh?: () => void; studio?: boolean }) {
  const node = el('div', { class: 'launchNotice', 'aria-live': 'polite' });
  let generation = 0;
  let graph = '';
  let blocked = false;
  let pending = false;

  function show(check: LaunchCheck | null, manual: boolean): void {
    pending = false;
    blocked = !!check?.block;
    opts.update();
    node.replaceChildren();
    node.classList.toggle('isBlock', blocked);
    const guide = check && launchGuide(check);
    if (check && !guide) {
      if (manual) node.append('未发现启动障碍。尚未验证模型连接和密钥。');
      return;
    }
    const retry = el('button', { type: 'button', class: 'setupRetry' }, ['重新检查']);
    retry.addEventListener('click', () => void inspect(graph, true));
    node.append(el('div', { class: 'setupLine' }, [
      el('span', {}, [guide?.title ?? '暂时无法检查运行环境。可以重试，也可以直接提交。']), retry,
    ]));
    if (guide && check) {
      const limit = check.warnings.some(w => w === 'git-default-limit' || w === 'planned-git-limit');
      const details = setupDetails(blocked ? '如何解决' : limit ? '查看运行条件' : '查看配置方法', guide.steps,
        limit && check.warnings.length === 1 ? undefined : check);
      details.open = manual && blocked;
      node.append(details);
    }
  }

  async function inspect(id: string, manual = false): Promise<void> {
    graph = id;
    const request = ++generation;
    pending = true;
    opts.update();
    node.replaceChildren(...(manual ? ['正在检查…'] : []));
    const slow = setTimeout(() => {
      if (request === generation && !manual) node.replaceChildren('正在检查运行环境…');
    }, 500);
    let check: LaunchCheck | null;
    try {
      check = await api.launchCheck(id, opts.studio);
    } catch {
      check = null;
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
