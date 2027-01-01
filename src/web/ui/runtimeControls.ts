import { RUNTIME_IDS, type RuntimeId } from '../../nodespec/runtime-id.ts';
import type { ModelEnv } from './api.ts';
import { el, runtimeLabel } from './util.ts';

function defaultChoice(label: string): HTMLOptionElement {
  const option = el('option', {}, [label]);
  option.value = '';
  return option;
}

export function runtimeSelect(node: string, defaultRuntime: RuntimeId, selected?: RuntimeId): HTMLSelectElement {
  const select = el('select', { 'aria-label': `${node} 运行时` });
  select.append(defaultChoice(`默认 · ${runtimeLabel(defaultRuntime)}`));
  for (const id of RUNTIME_IDS) select.append(el('option', { value: id }, [runtimeLabel(id)]));
  select.value = selected ?? '';
  return select;
}

export function runtimeEfforts(runtime: RuntimeId, env: ModelEnv | null): readonly string[] {
  return env?.efforts ?? (runtime === 'dsh' ? ['off', 'high', 'max'] : []);
}

export function compatibleModel(env: ModelEnv, value: string): boolean {
  return env.groups.some(group => group.models.some(model => `${group.provider}/${model.id}` === value));
}

export function fillRuntimeChoices(
  controls: { model: HTMLSelectElement; effort: HTMLSelectElement },
  runtime: RuntimeId,
  env: ModelEnv | null,
  presetModel: string | undefined,
  retained: { model?: string; effort?: string },
  preserveRetained: boolean,
): void {
  const { model, effort } = controls;
  const defaultModel = presetModel ?? env?.default;
  model.replaceChildren(defaultChoice(defaultModel ? `默认 · ${defaultModel}` : '默认'));
  for (const group of env?.groups ?? []) {
    const optgroup = el('optgroup', { label: group.provider });
    for (const item of group.models) {
      const label = item.inputModalities?.includes('image') ? `${item.id} · vision` : item.id;
      optgroup.append(el('option', { value: `${group.provider}/${item.id}` }, [label]));
    }
    model.append(optgroup);
  }
  if (preserveRetained && retained.model && (!env || !compatibleModel(env, retained.model))) {
    model.append(el('option', { value: retained.model }, [`${retained.model} · 当前`]));
  }
  model.value = retained.model ?? '';
  if (model.selectedIndex < 0) model.value = '';

  const defaultEffort = env?.reasoningEffort ?? (runtime === 'dsh' ? 'high' : '运行时缺省');
  effort.replaceChildren(defaultChoice(`默认 · ${defaultEffort}`));
  const efforts = runtimeEfforts(runtime, env);
  for (const item of efforts) effort.append(el('option', { value: item }, [item]));
  if (preserveRetained && retained.effort && !efforts.includes(retained.effort)) {
    effort.append(el('option', { value: retained.effort }, [`${retained.effort} · 当前`]));
  }
  effort.value = retained.effort ?? '';
  if (effort.selectedIndex < 0) effort.value = '';
}
