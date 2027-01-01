import type { FrozenGraph } from '../graph/loader.ts';
import type { NodeParamSet } from '../events/fold.ts';
import { agentBaseModel } from '../nodespec/install.ts';
import { catalogEntryOf, profilePatchPathIn, readModelCatalog, resolveModelComposite } from '../nodespec/dshmodels.ts';
import { effectiveNodeRuntime, getRuntime, involvedRuntimes, runtimeSupportsBlackboxImages, type RuntimeId } from '../nodespec/runtime.ts';

export interface InputVisionCheck {
  imageDelivery: 'native' | 'blocked';
  mode: 'automatic' | 'explicit' | 'unavailable';
  total?: number;
  withoutVision?: number;
  unknown?: number;
  withoutVisionNames?: string[];
  unknownNames?: string[];
  blockedRuntimes?: RuntimeId[];
  blockedNodes?: string[];
  reason?: string;
}

export function checkInputVision(
  graph: Pick<FrozenGraph, 'nodes'>,
  runtime: RuntimeId,
  params: NodeParamSet,
  opts: { dshHome?: string; automatic?: boolean } = {},
): InputVisionCheck {
  const blockedRuntimes = involvedRuntimes(graph, runtime, params).filter(id =>
    !runtimeSupportsBlackboxImages(id) && !getRuntime(id).probe({ dshHome: opts.dshHome }).enhanced,
  );
  const blockedNodes = graph.nodes
    .filter(node => blockedRuntimes.includes(effectiveNodeRuntime(runtime, params, node.name)))
    .map(node => node.name);
  const delivery = {
    imageDelivery: blockedRuntimes.length > 0 ? 'blocked' as const : 'native' as const,
    blockedRuntimes,
    blockedNodes,
  };
  if (opts.automatic) return { ...delivery, mode: 'automatic' };

  const withoutVisionNames: string[] = [];
  const unknownNames: string[] = [];
  for (const id of involvedRuntimes(graph, runtime, params)) {
    const adapter = getRuntime(id);
    const paths = id === 'dsh' && opts.dshHome ? { profilePatch: profilePatchPathIn(opts.dshHome) } : undefined;
    const catalog = paths ? readModelCatalog(paths) : adapter.modelCatalog();
    const base = paths ? agentBaseModel(paths) : adapter.baseModel();
    for (const node of graph.nodes.filter(n => effectiveNodeRuntime(runtime, params, n.name) === id)) {
      const raw = params.nodeModels?.[node.name] ?? node.spec.model ?? base.model;
      const entry = catalogEntryOf(catalog, resolveModelComposite(raw, catalog, base.provider));
      if (entry === undefined) unknownNames.push(node.name);
      else if (!entry.inputModalities.includes('image')) withoutVisionNames.push(node.name);
    }
  }
  return {
    ...delivery, mode: 'explicit', total: graph.nodes.length,
    withoutVision: withoutVisionNames.length, unknown: unknownNames.length,
    withoutVisionNames, unknownNames,
  };
}

export { inputVisionSummary } from './input-vision-summary.ts';
