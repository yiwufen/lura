import { loadNamedGraph } from '../graph/resolve.ts';
import { loadRegistry } from '../nodespec/registry.ts';
import { catalogEntryOf } from '../nodespec/dshmodels.ts';
import { getRuntime, resolveRuntimeModel, runtimeSupportsBlackboxImages, type RuntimeId } from '../nodespec/runtime.ts';

export interface InputVisionCheck {
  imageDelivery: 'native' | 'blocked';
  mode: 'automatic' | 'explicit' | 'unavailable';
  total?: number;
  withoutVision?: number;
  unknown?: number;
  withoutVisionNames?: string[];
  unknownNames?: string[];
  reason?: string;
}

/** 只统计默认模型；节点覆盖后的权威拦截仍在发起入口与调度器。 */
export function checkInputVision(opts: { graph: string; runtime: RuntimeId; home: string; presetsDir?: string }): InputVisionCheck {
  const imageDelivery = runtimeSupportsBlackboxImages(opts.runtime) || getRuntime(opts.runtime).probe().enhanced ? 'native' : 'blocked';
  if (opts.graph === '') return { imageDelivery, mode: 'automatic' };
  try {
    const registry = loadRegistry(opts.presetsDir ?? `${opts.home}/presets`);
    const graph = loadNamedGraph(opts.graph, registry, opts.home);
    const adapter = getRuntime(opts.runtime);
    const catalog = adapter.modelCatalog();
    const withoutVisionNames: string[] = [];
    const unknownNames: string[] = [];
    for (const node of graph.nodes) {
      const raw = node.spec.model ?? adapter.baseModel().model;
      const entry = catalogEntryOf(catalog, resolveRuntimeModel(opts.runtime, raw));
      if (entry === undefined) unknownNames.push(node.name);
      else if (!entry.inputModalities.includes('image')) withoutVisionNames.push(node.name);
    }
    return {
      imageDelivery, mode: 'explicit', total: graph.nodes.length,
      withoutVision: withoutVisionNames.length, unknown: unknownNames.length,
      withoutVisionNames, unknownNames,
    };
  } catch (error) {
    return { imageDelivery, mode: 'unavailable', reason: (error as Error).message };
  }
}

export { inputVisionSummary } from './input-vision-summary.ts';
