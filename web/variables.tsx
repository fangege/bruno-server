import { createContext, useContext, useRef, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { resolver } from '../variables.ts';
import type { Data } from '../model.ts';
export const Layers = createContext<Data['vars'][]>([]);
type Props = {
  value: string;
  onValue: (s: string) => void;
  placeholder: string;
  className?: string;
  multiline?: boolean;
  secret?: boolean;
  onEnter?: () => void;
};
export function Field({ value, onValue, multiline, secret, onEnter, ...props }: Props) {
  const layers = useContext(Layers);
  const [pos, setPos] = useState<number | null>(null);
  const [selected, pick] = useState(0);
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const prefix = pos === null ? null : value.slice(0, pos).match(/{{([^{}]*)$/);
  const { names, interpolate } = resolver(layers);
  const choices = prefix
    ? names.filter((n) => n.toLowerCase().includes(prefix[1].trim().toLowerCase())).slice(0, 10)
    : [];
  const rect = choices.length ? ref.current?.getBoundingClientRect() : undefined;
  function insert(name: string) {
    if (!prefix || pos === null) return;
    const next = value.slice(0, pos - prefix[0].length) + '{{' + name + '}}';
    onValue(next + value.slice(pos).replace(/^}}/, ''));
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
      if (!(event.target instanceof Element && event.target.closest('.suggest'))) setPos(null);
    };
    window.addEventListener('scroll', close, true);
    return () => window.removeEventListener('scroll', close, true);
  }, [pos]);
  const input = {
    ...props,
    value,
    title: preview(),
    autoComplete: 'off',
    ref: (el: HTMLInputElement | HTMLTextAreaElement | null) => {
      ref.current = el;
    },
    onBlur: () => setPos(null),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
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
      {multiline ? <textarea {...input} /> : <input type={secret ? 'password' : 'text'} {...input} />}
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
          document.querySelector('.app')!,
        )}
    </>
  );
}
