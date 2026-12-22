import { Problem, type Data, type Item } from './model.ts';
export function parentsFor(list: Item[], parentId: number | null) {
  const parents: Item[] = [];
  while (parentId !== null) {
    const parent = list.find((n) => n.id === parentId);
    if (!parent || parents.includes(parent) || !['folder', 'collection'].includes(parent.kind))
      throw new Problem('集合已变化');
    parents.unshift(parent);
    parentId = parent.parent_id;
  }
  return parents;
}
export function hasScripts(n: Item) {
  return !!(n.data.preRequest?.trim() || n.data.postResponse?.trim() || n.data.tests?.trim());
}
export function layersFor(list: Item[], request: Item, environmentId: number | null, globals: Data['vars']) {
  const parents = parentsFor(list, request.parent_id);
  const root = parents[0] ?? request;
  const layers = parents.map((n) => n.data.vars);
  if (environmentId) {
    const env = list.find(
      (n) => n.id === environmentId && n.kind === 'environment' && n.parent_id === root.id,
    );
    if (!env) throw new Problem('请选择当前集合下的环境');
    layers.push(env.data.vars);
  }
  return [globals, ...layers];
}
export function resolver(layers: Data['vars'][], onMissing?: (name: string) => string) {
  const vars = new Map<string, string>();
  for (const rows of layers)
    for (const row of rows) if (row.enabled && row.name.trim()) vars.set(row.name.trim(), row.value);
  const cache = new Map<string, string>();
  let budget = 4 * 1024 * 1024;
  function expand(s: string, path: string[]): string {
    if (path.length > 20) throw new Problem('变量嵌套超过 20 层');
    return s.replace(/{{\s*([^{}]+?)\s*}}/g, (_, name: string) => {
      if (path.includes(name)) throw new Problem('变量循环引用：' + [...path, name].join(' → '));
      const raw = vars.get(name);
      if (raw === undefined && onMissing) return onMissing(name);
      if (raw === undefined) throw new Problem('变量未定义：' + name);
      const result = cache.get(name) ?? expand(raw, [...path, name]);
      cache.set(name, result);
      budget -= result.length + 1;
      if (budget < 0) throw new Problem('变量展开过大');
      return result;
    });
  }
  return { names: [...vars.keys()], interpolate: (s: string) => expand(s, []) };
}
