import { createContext, useContext, useRef, useState, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { resolver } from '../variables.ts';
import type { Data } from '../model.ts';
export const OpenVariable = createContext<((name: string) => void) | undefined>(undefined);
export function focusVariable(root: HTMLElement, index: number) {
  const input = root.querySelector<HTMLInputElement>(`.varPairs [data-var-row="${index}"] [data-var-value]`);
  input?.focus({ preventScroll: true });
  input?.scrollIntoView({ block: 'center', inline: 'nearest' });
}
export const Layers = createContext<Data['vars'][]>([]);
export function variableDisplay(layers: Data['vars'][]) {
  const masked = layers.map((rows) => rows.map((r) => (r.secret ? { ...r, value: '••••••' } : r)));
  const { names, interpolate } = resolver(masked);
  function tokenClass(token: string) {
    try {
      interpolate(token);
      return 'resolved';
    } catch {
      return 'unresolved';
    }
  }
  return { names, interpolate, tokenClass };
}
export function completionEnd(after: string) {
  return after.match(/^[^{}\s"']*}}/)?.[0].length ?? 0;
}
type Props = {
  value: string;
  onValue: (s: string) => void;
  placeholder: string;
  className?: string;
  secret?: boolean;
  'data-var-value'?: boolean;
  onEnter?: () => void;
};
export function Field({ value, onValue, secret, onEnter, ...props }: Props) {
  const layers = useContext(Layers);
  const openVariable = useContext(OpenVariable);
  const [pos, setPos] = useState<number | null>(null);
  const [selected, pick] = useState(0);
  const ref = useRef<HTMLInputElement | null>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const [composing, setComposing] = useState(false);
  const prefix = pos === null ? null : value.slice(0, pos).match(/{{([^{}]*)$/);
  const { names, interpolate, tokenClass } = variableDisplay(layers);
  const tokens =
    !secret && !composing && layers.length && value.includes('{{') ? value.split(/({{[^{}]+}})/g) : [];
  const highlighted = tokens.length > 1;
  const syncScroll = () => {
    if (mirror.current && ref.current) mirror.current.scrollLeft = ref.current.scrollLeft;
  };
  useLayoutEffect(syncScroll, [value, highlighted]);
  const choices = prefix
    ? names.filter((n) => n.toLowerCase().includes(prefix[1].trim().toLowerCase())).slice(0, 10)
    : [];
  const rect = choices.length ? ref.current?.getBoundingClientRect() : undefined;
  function insert(name: string) {
    if (!prefix || pos === null) return;
    const next = value.slice(0, pos - prefix[0].length) + '{{' + name + '}}';
    onValue(next + value.slice(pos + completionEnd(value.slice(pos))));
    setPos(null);
    requestAnimationFrame(() => ref.current?.setSelectionRange(next.length, next.length));
  }
  function preview() {
    if (secret || !value.includes('{{')) return undefined;
    try {
      return interpolate(value).slice(0, 400);
    } catch (e) {
      return (e as Error).message;
    }
  }
  useEffect(() => {
    if (pos === null) return;
    const close = (event: Event) => {
      if (event.target === ref.current || event.target === mirror.current) return;
      if (event.target instanceof Node && event.target.contains(ref.current)) setPos(null);
    };
    window.addEventListener('scroll', close, true);
    return () => window.removeEventListener('scroll', close, true);
  }, [pos]);
  const input = {
    ...props,
    value,
    title: preview(),
    autoComplete: 'off',
    ref: (el: HTMLInputElement | null) => {
      ref.current = el;
    },
    onBlur: () => setPos(null),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      onValue(e.target.value);
      setPos(e.target.selectionStart);
      pick(0);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey) return;
      if (choices.length) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          pick((selected + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length);
          return;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          insert(choices[selected] ?? choices[0]);
          return;
        }
      }
      if (['Escape', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) setPos(null);
      if (e.key === 'Enter') onEnter?.();
    },
    onClick: () => setPos(null),
  };
  return (
    <>
      {secret ? (
        <input type="password" {...input} />
      ) : (
        <div className={'variableField' + (highlighted ? ' highlighting' : '')}>
          {highlighted && (
            <div aria-hidden="true" className="variableMirror" ref={mirror}>
              {tokens.map((text, i) =>
                i % 2 ? (
                  <mark key={i} className={tokenClass(text)}>
                    {text}
                  </mark>
                ) : (
                  text
                ),
              )}
            </div>
          )}
          <input
            type="text"
            {...input}
            spellCheck={false}
            onScroll={syncScroll}
            onClick={(event) => {
              setPos(null);
              const field = event.currentTarget;
              if (event.ctrlKey || event.metaKey || event.shiftKey) return;
              if (event.detail === 1 && field.selectionStart !== field.selectionEnd) return;
              if (!openVariable || !mirror.current) return;
              for (const mark of mirror.current.querySelectorAll('mark')) {
                const rect = mark.getBoundingClientRect();
                if (event.clientX >= rect.left && event.clientX < rect.right) {
                  const name = mark.textContent?.slice(2, -2).trim();
                  if (name) openVariable(name);
                  return;
                }
              }
            }}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
          />
        </div>
      )}
      {rect &&
        choices.length > 0 &&
        createPortal(
          <div
            className="suggest"
            style={{
              left: Math.min(rect.left, window.innerWidth - 240),
              top: rect.bottom + 260 < window.innerHeight ? rect.bottom + 3 : undefined,
              bottom: rect.bottom + 260 >= window.innerHeight ? window.innerHeight - rect.top + 3 : undefined,
            }}
          >
            {choices.map((n, i) => (
              <button
                key={n}
                className={i === selected ? 'selected' : ''}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insert(n);
                }}
              >
                {'{{' + n + '}}'}
              </button>
            ))}
          </div>,
          ref.current?.closest('dialog') ?? document.querySelector('.app')!,
        )}
    </>
  );
}
