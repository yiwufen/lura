/**
 * Antigravity 模型目录线形解析（纯函数，ADR-040）：
 * 1) ACP initialize + session/new 响应（models.availableModels / configOptions[id=model|thought_level] / promptCapabilities.image）
 * 2) `agy models` 纯文本输出回退（每行 `<slug>  <Display Name>`）
 */

export interface WireAgyModel {
  id: string;
  displayName?: string;
  inputModalities?: string[];
  supportedReasoningEfforts?: string[];
  isDefault?: boolean;
}

export interface ExtractedAgyCatalog {
  models: WireAgyModel[];
  efforts: string[];
  promptImageCapable: boolean | null;
}

/** 从 ACP initialize 响应提取宿主显式声明的图片输入能力（未声明 = null，不臆断） */
export function extractAcpPromptImageCapable(initResult: unknown): boolean | null {
  if (typeof initResult !== 'object' || initResult === null) return null;
  const caps = (initResult as Record<string, unknown>)['agentCapabilities'];
  if (typeof caps !== 'object' || caps === null) return null;
  const promptCaps = (caps as Record<string, unknown>)['promptCapabilities'];
  if (typeof promptCaps !== 'object' || promptCaps === null) return null;
  const image = (promptCaps as Record<string, unknown>)['image'];
  return typeof image === 'boolean' ? image : null;
}

export function normalizeEffortSlug(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (s.length === 0) return null;
  if (s === 'extra' || s === 'extra high' || s === 'extra_high') return 'xhigh';
  return s;
}

function readModalities(obj: Record<string, unknown>): string[] | undefined {
  const direct = obj['inputModalities'];
  if (Array.isArray(direct)) {
    const list = direct.filter((x): x is string => typeof x === 'string' && x.length > 0);
    if (list.length > 0) return list;
  }
  const meta = obj['_meta'];
  if (typeof meta === 'object' && meta !== null) {
    const metaMod = (meta as Record<string, unknown>)['inputModalities'];
    if (Array.isArray(metaMod)) {
      const list = metaMod.filter((x): x is string => typeof x === 'string' && x.length > 0);
      if (list.length > 0) return list;
    }
  }
  return undefined;
}

export function flattenConfigOptions(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return [];
  const out: Record<string, unknown>[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    if (Array.isArray(rec['options'])) {
      for (const sub of rec['options']) {
        if (typeof sub === 'object' && sub !== null) out.push(sub as Record<string, unknown>);
      }
    } else {
      out.push(rec);
    }
  }
  return out;
}

/** 从 ACP session/new 响应提取模型清单与思考深度选项 */
export function extractAcpSessionCatalog(
  sessionNewResult: unknown,
  promptImageCapable: boolean | null,
): ExtractedAgyCatalog {
  const models: WireAgyModel[] = [];
  const seen = new Set<string>();
  const efforts: string[] = [];

  if (typeof sessionNewResult !== 'object' || sessionNewResult === null) {
    return { models, efforts, promptImageCapable };
  }
  const res = sessionNewResult as Record<string, unknown>;

  // 1) 提取全局 thought_level 选项（configOptions）
  const configOptions = Array.isArray(res['configOptions']) ? res['configOptions'] : [];
  let modelConfig: Record<string, unknown> | null = null;
  for (const rawOpt of configOptions) {
    if (typeof rawOpt !== 'object' || rawOpt === null) continue;
    const opt = rawOpt as Record<string, unknown>;
    const id = typeof opt['id'] === 'string' ? opt['id'] : '';
    const category = typeof opt['category'] === 'string' ? opt['category'] : '';
    if (id === 'model' || category === 'model') {
      modelConfig = opt;
    } else if (id === 'thought_level' || id === 'effort' || category === 'thought_level') {
      for (const entry of flattenConfigOptions(opt['options'])) {
        const val = typeof entry['value'] === 'string' ? entry['value'] : typeof entry['id'] === 'string' ? entry['id'] : '';
        const norm = normalizeEffortSlug(val);
        if (norm !== null && !efforts.includes(norm)) efforts.push(norm);
      }
    }
  }

  const pushModel = (m: WireAgyModel): void => {
    if (m.id.length === 0 || seen.has(m.id)) return;
    seen.add(m.id);
    models.push(m);
  };

  // 2) 优先读取标准 ACP models.availableModels（含 currentModelId）
  const modelsObj = typeof res['models'] === 'object' && res['models'] !== null
    ? (res['models'] as Record<string, unknown>)
    : null;
  const currentModelId = typeof modelsObj?.['currentModelId'] === 'string' ? modelsObj['currentModelId'] : undefined;
  const available = Array.isArray(modelsObj?.['availableModels']) ? modelsObj['availableModels'] : [];
  for (const item of available) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec['modelId'] === 'string' ? rec['modelId'] : typeof rec['id'] === 'string' ? rec['id'] : '';
    if (id.length === 0) continue;
    const name = typeof rec['name'] === 'string' && rec['name'].length > 0
      ? rec['name']
      : typeof rec['displayName'] === 'string' && rec['displayName'].length > 0
        ? rec['displayName']
        : undefined;
    const explicitModalities = readModalities(rec);
    const modalities = explicitModalities ?? (promptImageCapable === true ? ['text', 'image'] : promptImageCapable === false ? ['text'] : undefined);
    const isDefault = rec['isDefault'] === true || (currentModelId !== undefined && id === currentModelId);
    pushModel({
      id,
      ...(name !== undefined ? { displayName: name } : {}),
      ...(modalities !== undefined ? { inputModalities: modalities } : {}),
      ...(efforts.length > 0 ? { supportedReasoningEfforts: [...efforts] } : {}),
      ...(isDefault ? { isDefault: true } : {}),
    });
  }

  // 3) 仅当 models.availableModels 缺席或为空时，回退读取 configOptions[id=model]
  //    （实测 agy 1.6.4 同时返回 23 个带档位 slug 的 availableModels 与 8 个家族名 configOptions，合并会产生重复项与双 isDefault）
  if (models.length === 0 && modelConfig !== null) {
    const currentValue = typeof modelConfig['currentValue'] === 'string' ? modelConfig['currentValue'] : undefined;
    for (const entry of flattenConfigOptions(modelConfig['options'])) {
      const id = typeof entry['value'] === 'string' ? entry['value'] : typeof entry['id'] === 'string' ? entry['id'] : '';
      if (id.length === 0) continue;
      const name = typeof entry['name'] === 'string' && entry['name'].length > 0 ? entry['name'] : undefined;
      const explicitModalities = readModalities(entry);
      const modalities = explicitModalities ?? (promptImageCapable === true ? ['text', 'image'] : promptImageCapable === false ? ['text'] : undefined);
      const isDefault = entry['isDefault'] === true || (currentValue !== undefined && id === currentValue);
      pushModel({
        id,
        ...(name !== undefined ? { displayName: name } : {}),
        ...(modalities !== undefined ? { inputModalities: modalities } : {}),
        ...(efforts.length > 0 ? { supportedReasoningEfforts: [...efforts] } : {}),
        ...(isDefault ? { isDefault: true } : {}),
      });
    }
  }

  return { models, efforts, promptImageCapable };
}

/**
 * 解析 `agy models` 纯文本输出（ACP 不可达时的回退源）：
 * 例：`gemini-4-neon-high       Gemini Neon (High)`
 * 不带视觉能力与缺省档猜测（诚实省略，由消费侧按实际声明处理）。
 */
export function parseAgyModelsText(output: string): WireAgyModel[] {
  const models: WireAgyModel[] = [];
  const seen = new Set<string>();
  for (const rawLine of output.split(/\r?\n/)) {
    // 剥离 ANSI 色彩转义后再解析，防止 CLI 在 TTY/FORCE_COLOR 下带入控制序列
    const line = rawLine.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
    if (line.length === 0) continue;
    // 跳过表头/提示/省略号行
    if (/^(?:available models|model\b|warning:|error:|hint:|\.\.\.)/i.test(line)) continue;
    const m = /^([a-z0-9][a-z0-9._:/-]*)(?:\s+(.+))?$/i.exec(line);
    if (m === null) continue;
    const id = m[1]!;
    // 拒绝以冒号或句点结尾的标签词（如 Note: / Info: / Default:），并要求含有效 slug 分隔或数字
    if (/[.:]$/.test(id)) continue;
    if (!/[-_/\d]|:[a-z0-9]/i.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const displayName = m[2]?.trim();
    models.push({
      id,
      ...(displayName !== undefined && displayName.length > 0 ? { displayName } : {}),
    });
  }
  return models;
}
