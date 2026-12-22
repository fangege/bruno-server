import { useEffect, useRef, useContext } from 'react';
import { basicSetup } from 'codemirror';
import { EditorView, Decoration, MatchDecorator, ViewPlugin, keymap } from '@codemirror/view';
import { EditorState, StateEffect, Prec } from '@codemirror/state';
import { json } from '@codemirror/lang-json';
import { oneDark } from '@codemirror/theme-one-dark';
import { foldAll, unfoldAll } from '@codemirror/language';
import { autocompletion, acceptCompletion, closeCompletion } from '@codemirror/autocomplete';
import { Layers, variableDisplay, completionEnd } from './variables.tsx';
const refreshVariables = StateEffect.define<null>();
function variableMarks(scopes: React.RefObject<ReturnType<typeof variableDisplay>>) {
  const matcher = new MatchDecorator({
    regexp: /\{\{[^{}\n]+\}\}/g,
    decoration: ([token]) =>
      Decoration.mark({ class: 'cm-variableToken ' + scopes.current.tokenClass(token) }),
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
  change,
  dark,
}: {
  text: string;
  plain?: boolean;
  change?: (s: string) => void;
  dark: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const syncing = useRef(false);
  const current = useRef(change);
  current.current = change;
  const scopes = useContext(Layers);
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
        plain ? [] : json(),
        readonly ? [] : variableMarks(display),
        dark ? oneDark : [],
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': readonly ? 'JSON response' : 'Request body' }),
        EditorState.readOnly.of(readonly),
        EditorView.editable.of(!readonly),
        readonly
          ? []
          : [
              Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }])),
              autocompletion({
                interactionDelay: 0,
                activateOnTypingDelay: 60,
                override: [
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
                            to + completionEnd(view.state.doc.sliceString(to, view.state.doc.lineAt(to).to));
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
  }, [dark, readonly, plain]);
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
          <button onClick={() => foldAll(editor.current!)}>全部折叠</button>
          <button onClick={() => unfoldAll(editor.current!)}>全部展开</button>
        </div>
      )}
      <div className="cmHost" ref={host} />
    </div>
  );
}
