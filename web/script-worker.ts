import { evaluate } from './quickjs.ts';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core';
declare const GUEST: string;
self.onmessage = async ({ data }) => {
  try {
    const engine = await newQuickJSWASMModuleFromVariant(
      newVariant(variant, { wasmLocation: '/quickjs.wasm' }),
    );
    self.postMessage(evaluate(engine, GUEST, data));
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
