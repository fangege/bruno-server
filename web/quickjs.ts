import type { QuickJSWASMModule } from 'quickjs-emscripten-core';
export function evaluate(engine: QuickJSWASMModule, GUEST: string, data: unknown) {
  const vm = engine.newContext();
  try {
    vm.runtime.setMemoryLimit(48 * 1024 * 1024);
    vm.runtime.setMaxStackSize(512 * 1024);
    const end = performance.now() + 1000;
    vm.runtime.setInterruptHandler(() => performance.now() > end);
    const input = vm.newString(JSON.stringify(data));
    vm.setProp(vm.global, 'inputJSON', input);
    input.dispose();
    const result = vm.evalCode(GUEST + '\n;globalThis.outputJSON', 'bruno.js', { type: 'global' });
    try {
      if (result.error) throw Error(performance.now() >= end ? '脚本超时' : '脚本执行失败或超出内存限制');
      if (vm.typeof(result.value) !== 'string') throw Error('脚本未返回结果');
      const json = vm.getString(result.value);
      if (json.length > 512 * 1024) throw Error('脚本输出超过 512 KB');
      return JSON.parse(json);
    } finally {
      result.dispose();
    }
  } finally {
    vm.dispose();
  }
}
