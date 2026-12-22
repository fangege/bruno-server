import { useState, useEffect, useRef } from 'react';
import {
  IconHome,
  IconChevronDown,
  IconCheck,
  IconPlus,
  IconX,
  IconPencil,
  IconTrash,
} from '@tabler/icons-react';

type Space = { id: number; name: string; version: number };
type Mode = '工作区' | '新建工作区' | '重命名工作区' | '删除工作区';
type Props = {
  id: number;
  activate: (id: number) => void;
  canLeave: () => Promise<boolean>;
  api: <T>(path: string, method?: string, body?: unknown) => Promise<T>;
};
export function WorkspacePicker({ id, activate, canLeave, api }: Props) {
  const [visible, show] = useState(false);
  useEffect(() => {
    if (visible) dialog.current?.showModal();
  }, [visible]);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [mode, setMode] = useState<Mode>('工作区');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const current = spaces.find((w) => w.id === id);
  async function refresh() {
    setPending(true);
    setError('');
    try {
      setSpaces(await api<Space[]>('workspaces'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  useEffect(() => {
    refresh();
  }, []);
  function open(next: Mode) {
    setMode(next);
    setName(next === '重命名工作区' ? current!.name : '');
    setError('');
  }
  async function switchTo(next: number) {
    if (next !== id && !(await canLeave())) return;
    dialog.current?.close();
    activate(next);
  }
  async function submit() {
    if (pending) return;
    const creating = mode === '新建工作区';
    const removing = mode === '删除工作区';
    if ((removing || creating) && !(await canLeave())) return;
    setPending(true);
    try {
      const saved = await api<Space>(
        'workspaces' + (creating ? '' : '/' + id),
        creating ? 'POST' : removing ? 'DELETE' : 'PUT',
        { name: name.trim(), version: current?.version },
      );
      if (creating || removing) activate(removing ? 1 : saved.id);
      else setSpaces((list) => list.map((w) => (w.id === id ? saved : w)));
      dialog.current?.close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  const deleting = mode === '删除工作区';
  return (
    <>
      <button
        className="spaceTrigger"
        title="切换工作区"
        onClick={() => {
          open('工作区');
          refresh();
          show(true);
        }}
      >
        <IconHome />
        <span>{current?.name ?? '工作区 #' + id}</span>
        <IconChevronDown />
      </button>
      {visible && (
        <dialog
          onClose={() => show(false)}
          ref={dialog}
          className="spaces"
          onCancel={(e) => {
            if (pending) e.preventDefault();
          }}
        >
          <div className="bar">
            <h3>{mode}</h3>
            <i />
            <button title="关闭" disabled={pending} onClick={() => dialog.current?.close()}>
              <IconX />
            </button>
          </div>
          {mode === '工作区' ? (
            <>
              <div className="spaceList">
                {spaces.map((w) => (
                  <button
                    key={w.id}
                    className={w.id === id ? 'selected' : ''}
                    disabled={pending}
                    onClick={() => switchTo(w.id)}
                  >
                    <IconHome />
                    <span>{w.name}</span>
                    <i />
                    {w.id === 1 && <small>默认</small>}
                    <small>#{w.id}</small>
                    {w.id === id && <IconCheck />}
                  </button>
                ))}
              </div>
              <div className="bar controls">
                <button disabled={pending} className="primary" onClick={() => open('新建工作区')}>
                  <IconPlus />
                  新建工作区
                </button>
                <i />
                {current && (
                  <button disabled={pending} onClick={() => open('重命名工作区')}>
                    <IconPencil />
                    重命名
                  </button>
                )}
                {current && id !== 1 && (
                  <button className="danger" disabled={pending} onClick={() => open('删除工作区')}>
                    <IconTrash />
                    删除
                  </button>
                )}
              </div>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              {deleting ? (
                <p>
                  将永久删除「{current?.name}
                  」中的全部集合、环境、全局变量和历史记录。输入工作区名称确认删除。
                </p>
              ) : (
                <p>工作区名称</p>
              )}
              <input
                key={mode}
                autoFocus
                className="box"
                placeholder="工作区名称"
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <div className="bar controls">
                <i />
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    open('工作区');
                    refresh();
                  }}
                >
                  取消
                </button>
                <button
                  className={deleting ? 'danger' : 'primary'}
                  disabled={pending || !name.trim() || (deleting && name !== current?.name)}
                >
                  {deleting ? '确认删除' : mode === '新建工作区' ? '创建' : '保存'}
                </button>
              </div>
            </form>
          )}
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
        </dialog>
      )}
    </>
  );
}
