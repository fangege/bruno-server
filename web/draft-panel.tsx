import { useEffect, useRef } from 'react';
import type { Data, Item } from '../model.ts';
import type { Draft } from './drafts.ts';
import { IconX } from '@tabler/icons-react';
function fields(base: Data, next: Data) {
  return (
    (Object.keys({ ...base, ...next }) as (keyof Data)[])
      .filter((k) => JSON.stringify(base[k]) !== JSON.stringify(next[k]))
      .join('、') || '无配置差异'
  );
}
function download(d: Draft) {
  const link = document.createElement('a');
  if (!confirm('导出的 JSON 可能包含手动填写的凭据，请妥善保管。继续导出？')) return;
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify({ name: d.name, data: d.data }, null, 2)], { type: 'application/json' }),
  );
  link.download = 'bruno-draft-' + d.id + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export function DraftPanel({
  id,
  drafts,
  items,
  close,
  choose,
  open,
  discard,
  keep,
  copy,
}: {
  id: number;
  drafts: Record<number, Draft>;
  items: Item[];
  close: () => void;
  choose: (id: number) => void;
  open: (id: number) => void;
  discard: (d: Draft) => void;
  keep: (d: Draft, n: Item) => void;
  copy: (d: Draft) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const draft = drafts[id];
  const remote = items.find((n) => n.id === id);
  const conflict = draft && remote && remote.version !== draft.baseVersion;
  const title = !draft
    ? '本地草稿'
    : !remote
      ? draft.js
        ? '原文件已删除'
        : '原请求已删除'
      : conflict
        ? draft.js
          ? '文件版本冲突'
          : '请求版本冲突'
        : '本地草稿';
  return (
    <dialog className="draftPanel" ref={dialog} onCancel={close} aria-label={title}>
      <div className="bar">
        <h3>{title}</h3>
        <i />
        <button title="关闭" onClick={close}>
          <IconX />
        </button>
      </div>
      {!draft ? (
        <div className="draftList">
          {Object.values(drafts)
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .map((d) => {
              const n = items.find((x) => x.id === d.id);
              return (
                <button key={d.id} onClick={() => choose(d.id)}>
                  <span>{d.name}</span>
                  <small>
                    #{d.id} · {new Date(d.updatedAt).toLocaleString()}
                  </small>
                  <i />
                  <b>
                    {!n
                      ? d.js
                        ? '原文件已删除'
                        : '原请求已删除'
                      : n.version !== d.baseVersion
                        ? '版本冲突'
                        : '查看'}
                  </b>
                </button>
              );
            })}
        </div>
      ) : (
        <>
          <p>
            {draft.name} · #{draft.id} · 草稿基于 v{draft.baseVersion}
            {remote ? ' · 服务端 v' + remote.version : ''}
          </p>
          {!remote &&
            (draft.js ? (
              <p>本地草稿仍在，可另存为新 JS 文件或导出 JSON。</p>
            ) : (
              <p>本地草稿仍在。可另存为新请求或导出 JSON。原请求中已加密保存的变量值需要重新填写。</p>
            ))}
          {conflict && (
            <p>
              保留本地版本会采用整份本地{draft.js ? '文件内容' : '请求配置'}
              ，保留服务端的名称和位置。请检查差异，确认后仍需手动保存。
            </p>
          )}
          <div className="draftCompare">
            {([['本地', draft.data], ...(remote ? [['服务端', remote.data]] : [])] as [string, Data][]).map(
              ([label, data]) => (
                <div key={label}>
                  <strong>{label}变更</strong>
                  <p>{fields(draft.baseData, data)}</p>
                  <details>
                    <summary>查看{label}内容</summary>
                    <pre>{draft.js ? data.body : JSON.stringify(data, null, 2)}</pre>
                  </details>
                </div>
              ),
            )}
          </div>
          <div className="bar controls">
            <button className="bad" onClick={() => discard(draft)}>
              {remote ? '使用服务端版本' : '放弃草稿'}
            </button>
            <button onClick={() => download(draft)}>导出草稿</button>
            <i />
            <button onClick={() => copy(draft)}>另存为</button>
            {remote && (
              <button className="primary" onClick={() => (conflict ? keep(draft, remote) : open(id))}>
                {conflict ? '保留本地版本' : '继续编辑'}
              </button>
            )}
          </div>
        </>
      )}
    </dialog>
  );
}
