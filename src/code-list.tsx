// Code mode, in the sidebar: conversations grouped by the folder they work in.
import React, { useSyncExternalStore } from "react";
import { MessageSquare, Plus, X } from "lucide-react";
import { codeStore, type CodeChat } from "./code-store";
import { t } from "./i18n";

export function CodeChatList() {
  const { folder, chats, activeId, busyId } = useSyncExternalStore(codeStore.subscribe, codeStore.get);
  // The open folder first, then the others by their newest conversation.
  const groups = new Map<string, CodeChat[]>();
  for (const c of [...chats].sort((a, b) => b.at - a.at)) groups.set(c.root, [...(groups.get(c.root) ?? []), c]);
  const roots = [...groups.keys()].sort((a, b) => Number(b === folder?.root) - Number(a === folder?.root));
  return (
    <>
      <nav className="primary-nav">
        <button
          className="nav-item selected"
          disabled={!folder}
          title={folder ? undefined : t("먼저 폴더를 여세요.")}
          onClick={() => codeStore.newChat()}
        >
          <Plus size={17} />
          <span>{t("새 대화")}</span>
        </button>
      </nav>
      <div className="chat-list code-chat-list">
        {roots.length ? (
          roots.map((root) => (
            <section key={root} aria-label={groups.get(root)![0].folder}>
              <div className="section-label" title={root}>
                <span>{groups.get(root)![0].folder}</span>
                <span>{groups.get(root)!.length}</span>
              </div>
              {groups.get(root)!.map((c) => (
                <div
                  key={c.id}
                  className={`chat-item code-chat-item ${c.id === activeId && root === folder?.root ? "active" : ""}`}
                >
                  <button className="code-chat-open" onClick={() => void codeStore.selectChat(c.id)}>
                    <MessageSquare size={14} />
                    <span>{c.title || t("새 대화")}</span>
                    {busyId === c.id && <i className="code-dot" aria-label={t("작업 중")} />}
                  </button>
                  {busyId !== c.id && (
                    <button
                      className="code-chat-remove"
                      aria-label={t("대화 지우기: {title}", { title: c.title })}
                      onClick={() => codeStore.removeChat(c.id)}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              ))}
            </section>
          ))
        ) : (
          <div className="empty-history">{t("아직 대화가 없습니다.")}</div>
        )}
      </div>
    </>
  );
}
