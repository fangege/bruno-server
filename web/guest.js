import { expect } from 'chai';
// Runs inside QuickJS. Input and output cross the boundary as JSON strings only.
const { request, response, variables, environment, globals, runtime, source } = JSON.parse(
  globalThis.inputJSON,
);
const values = new Map(Object.entries(runtime));
const edits = new Map();
const results = [],
  logs = [],
  changes = {};
const own = (obj, k) => (Object.hasOwn(obj, k) ? obj[k] : undefined);
const getVar = (k) => (values.has(k) ? values.get(k) : own(variables, k));
const setVar = (name, value) => {
  if (typeof name !== 'string' || !name.trim() || name.length > 255 || /[{}]/.test(name))
    throw Error('变量名无效');
  name = name.trim();
  if (value !== undefined && format(value) === undefined) throw Error('运行时变量必须支持 JSON 序列化');
  if (value === undefined) values.delete(name);
  else values.set(name, value);
  edits.set(name, value);
};
const format = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
function interpolate(text, path = []) {
  if (path.length > 20) throw Error('变量嵌套过深');
  return String(text).replace(/{{\s*([^{}]+?)\s*}}/g, (token, k) => {
    const v = getVar(k);
    if (v === undefined) return token;
    if (path.includes(k)) throw Error('变量循环引用');
    return interpolate(format(v), [...path, k]);
  });
}
const bru = {
  getVar,
  setVar,
  deleteVar: (k) => setVar(k, undefined),
  getAllVars: () => ({ ...variables, ...Object.fromEntries(values) }),
  interpolate,
  getEnvVar: (k) => (values.has(k) ? values.get(k) : own(environment, k)),
  setEnvVar: setVar,
  deleteEnvVar: (k) => setVar(k, undefined),
  getGlobalEnvVar: (k) => own(globals, k),
  getRequestVar: (k) => own(request.vars, k),
};
function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
const getHeader = (headers, k) => own(headers, String(k).toLowerCase());
const req = {
  getUrl: () => interpolate(request.url),
  setUrl: (url) => (changes.url = request.url = String(url)),
  getMethod: () => request.method,
  setMethod: (v) => (changes.method = request.method = String(v).toUpperCase()),
  getBody: () => parse(interpolate(request.body)),
  setBody: (v) => {
    changes.mode = typeof v === 'string' ? 'text' : 'json';
    changes.body = request.body = format(v);
  },
  getHeader: (k) => {
    const v = getHeader(request.headers, k);
    return v === undefined ? v : interpolate(v);
  },
  getHeaders: () => Object.fromEntries(Object.keys(request.headers).map((k) => [k, req.getHeader(k)])),
  setHeader: (k, v) => {
    k = String(k).toLowerCase();
    (changes.headers ??= Object.create(null))[k] = request.headers[k] = String(v);
  },
  deleteHeader: (k) => {
    k = String(k).toLowerCase();
    delete request.headers[k];
    (changes.headers ??= Object.create(null))[k] = null;
  },
};
const body = response ? parse(response.body) : undefined;
const res = response
  ? {
      status: response.status,
      body,
      headers: response.headers,
      responseTime: response.duration,
      getBody: () => body,
      getStatus: () => response.status,
      getStatusText: () => response.statusText,
      getHeader: (k) => getHeader(response.headers, k),
      getHeaders: () => response.headers,
      getResponseTime: () => response.duration,
    }
  : undefined;
function sync(v) {
  if (v && typeof v.then === 'function') throw Error('仅支持同步脚本');
}
function test(name, fn) {
  if (results.length >= 200) throw Error('单个脚本最多 200 个测试');
  const result = { name: String(name).slice(0, 200), passed: false };
  results.push(result);
  try {
    sync(fn());
    result.passed = true;
  } catch (e) {
    result.error = String(e).slice(0, 1000);
  }
}
const log = (...args) => {
  if (logs.length < 50)
    logs.push(
      args
        .map((v) => (typeof v === 'object' ? format(v) : String(v)))
        .join(' ')
        .slice(0, 1000),
    );
};
const console = { log, warn: log, error: log, info: log };
Object.assign(globalThis, { test, expect, bru, req, res, console });
let error;
try {
  sync((0, eval)(source));
} catch (e) {
  error = String(e).slice(0, 1000) || '脚本异常';
}
globalThis.outputJSON = JSON.stringify({
  results,
  logs,
  error,
  changes,
  edits: [...edits].map(([name, value]) => ({ name, value })),
});
