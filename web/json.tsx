import { createContext, useEffect, useRef, useContext } from 'react';
import { basicSetup } from 'codemirror';
import { EditorView, Decoration, MatchDecorator, ViewPlugin, keymap } from '@codemirror/view';
import { EditorState, StateEffect, Prec } from '@codemirror/state';
import { javascript } from '@codemirror/lang-javascript';
import { snippetCompletion, type CompletionContext } from '@codemirror/autocomplete';
const apis = {
  bru: [
    'getVar',
    'setVar',
    'deleteVar',
    'getAllVars',
    'interpolate',
    'getEnvVar',
    'setEnvVar',
    'deleteEnvVar',
    'getGlobalEnvVar',
    'getRequestVar',
  ],
  req: [
    'getUrl',
    'setUrl',
    'getMethod',
    'setMethod',
    'getBody',
    'setBody',
    'getHeader',
    'getHeaders',
    'setHeader',
    'deleteHeader',
  ],
  res: ['getBody', 'getStatus', 'getStatusText', 'getHeader', 'getHeaders', 'getResponseTime'],
  console: ['log', 'info', 'warn', 'error'],
};
export const ModulePaths = createContext<string[]>([]);
function completeScript(pre: boolean, names: string[], ctx: CompletionContext, paths: string[]) {
  const modulePath = ctx.matchBefore(/\brequire\(\s*["'][^"'\n]*/);
  if (modulePath) {
    const fragment = modulePath.text.split(/["']/).pop()!;
    return {
      from: modulePath.to - fragment.length,
      options: paths.map((path) => ({
        label: path,
        type: 'text',
        apply: JSON.stringify(path).slice(1, -1).replaceAll("'", "\\'"),
      })),
    };
  }
  const variable = ctx.matchBefore(/bru\.(?:getVar|getEnvVar|getRequestVar|getGlobalEnvVar)\(["'][^"']*/);
  if (variable)
    return {
      from: variable.to - variable.text.split(/["']/).pop()!.length,
      options: names.map((label) => ({ label, type: 'variable' })),
    };
  const m = ctx.matchBefore(/\b(?:bru|req|res|console)\.\w*/);
  if (m) {
    const obj = m.text.split('.')[0] as keyof typeof apis;
    if (pre && obj === 'res') return null;
    return {
      from: m.from + obj.length + 1,
      options: apis[obj].map((label) =>
        snippetCompletion(
          label +
            '(' +
            (label.startsWith('set') ||
            [
              'getVar',
              'log',
              'getEnvVar',
              'getHeader',
              'interpolate',
              'deleteVar',
              'deleteEnvVar',
              'getRequestVar',
              'getGlobalEnvVar',
              'deleteHeader',
              'warn',
              'info',
              'error',
            ].includes(label)
              ? '#{}'
              : '') +
            ')',
          { label, type: 'function' },
        ),
      ),
    };
  }
  const word = ctx.matchBefore(/\w+/);
  if (!word && !ctx.explicit) return null;
  return {
    from: word?.from ?? ctx.pos,
    options: [
      ...Object.keys(apis)
        .filter((label) => !pre || label !== 'res')
        .map((label) => ({ label, type: 'variable' })),
      snippetCompletion('require("#{./common}")', { label: 'require', type: 'function' }),
      snippetCompletion('module.exports = {#{} };', { label: 'module.exports', type: 'property' }),
      snippetCompletion('test("#{名称}", () => {\n\t#{}\n});', { label: 'test', type: 'function' }),
      snippetCompletion('expect(#{value}).to.equal(#{expected})', { label: 'expect', type: 'function' }),
    ],
  };
}
import { json } from '@codemirror/lang-json';
import { oneDark } from '@codemirror/theme-one-dark';
import { foldAll, unfoldAll } from '@codemirror/language';
import { autocompletion, acceptCompletion, closeCompletion } from '@codemirror/autocomplete';
import { Layers, OpenVariable, variableDisplay, completionEnd } from './variables.tsx';
const refreshVariables = StateEffect.define<null>();
function variableMarks(scopes: React.RefObject<ReturnType<typeof variableDisplay>>) {
  const matcher = new MatchDecorator({
    regexp: /\{\{[^{}\n]+\}\}/g,
    decoration: ([token]) =>
      Decoration.mark({
        class: 'cm-variableToken ' + scopes.current.tokenClass(token),
        attributes: { 'data-variable': token.slice(2, -2).trim() },
      }),
  });
  return ViewPlugin.define(
    (view) => ({
      marks: matcher.createDeco(view),
      update(update) {
        this.marks = update.transactions.some((t) => t.effects.some((e) => e.is(refreshVariables)))
          ? matcher.createDeco(update.view)
          : matcher.updateDeco(update, this.marks);
      },
    }),
    { decorations: (plugin) => plugin.marks },
  );
}
export function JsonEditor({
  text,
  plain = false,
  script,
  change,
  dark,
}: {
  text: string;
  plain?: boolean;
  script?: string;
  change?: (s: string) => void;
  dark: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const syncing = useRef(false);
  const current = useRef(change);
  current.current = change;
  const paths = useContext(ModulePaths);
  const pathsRef = useRef(paths);
  pathsRef.current = paths;
  const scopes = useContext(Layers);
  const openVariable = useContext(OpenVariable);
  const layers = useRef(scopes);
  const display = useRef(variableDisplay(scopes));
  useEffect(() => {
    if (
      !change ||
      (scopes.length === layers.current.length && scopes.every((rows, i) => rows === layers.current[i]))
    )
      return;
    layers.current = scopes;
    display.current = variableDisplay(scopes);
    if (editor.current) {
      closeCompletion(editor.current);
      editor.current.dispatch({ effects: refreshVariables.of(null) });
    }
  }, [scopes, change]);
  const readonly = !change;
  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      doc: text,
      extensions: [
        basicSetup,
        script ? javascript() : plain ? [] : json(),
        readonly ? [] : variableMarks(display),
        dark ? oneDark : [],
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          'aria-label': script ?? (readonly ? 'JSON response' : 'Request body'),
        }),
        EditorState.readOnly.of(readonly),
        EditorView.editable.of(!readonly),
        readonly
          ? []
          : [
              Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }])),
              autocompletion({
                interactionDelay: 0,
                activateOnTypingDelay: 60,
                override: script
                  ? [
                      (ctx) =>
                        completeScript(script === 'preRequest', display.current.names, ctx, pathsRef.current),
                    ]
                  : [
                      (ctx) => {
                        const prefix = ctx.matchBefore(/\{\{[^{}\n]*/);
                        if (!prefix) return null;
                        return {
                          from: prefix.from + 2,
                          options: display.current.names.map((name) => ({
                            label: name,
                            type: 'variable',
                            apply(view, _completion, from, to) {
                              const end =
                                to +
                                completionEnd(view.state.doc.sliceString(to, view.state.doc.lineAt(to).to));
                              const insert = name + '}}';
                              view.dispatch({
                                changes: { from, to: end, insert },
                                selection: { anchor: from + insert.length },
                                userEvent: 'input.complete',
                              });
                            },
                          })),
                        };
                      },
                    ],
              }),
            ],
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !syncing.current) current.current?.(update.state.doc.toString());
        }),
      ],
    });
    editor.current = view;
    return () => {
      view.destroy();
      editor.current = null;
    };
  }, [dark, readonly, plain, script]);
  useEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== text) {
      syncing.current = true;
      try {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
      } finally {
        syncing.current = false;
      }
    }
  }, [text]);
  return (
    <div className="jsonEditor">
      {!plain && (
        <div className="bar">
          <button type="button" onClick={() => foldAll(editor.current!)}>
            全部折叠
          </button>
          <button type="button" onClick={() => unfoldAll(editor.current!)}>
            全部展开
          </button>
        </div>
      )}
      <div
        className="cmHost"
        ref={host}
        onClick={(event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.detail === 1 && !editor.current?.state.selection.main.empty) return;
          if (!openVariable || readonly || script || !(event.target instanceof Element)) return;
          const name = event.target.closest<HTMLElement>('.cm-variableToken')?.dataset.variable;
          if (name) openVariable(name);
        }}
      />
    </div>
  );
}
