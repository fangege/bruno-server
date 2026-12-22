import variant from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import { parentPort, workerData } from 'node:worker_threads';
import { evaluate } from './quickjs.ts';
declare const GUEST: string;
const vm = await newQuickJSWASMModuleFromVariant(variant);
parentPort!.postMessage(evaluate(vm, GUEST, workerData));
