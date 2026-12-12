import React, { useEffect, useMemo, useState } from "react";
import { api } from "../../shared/api/client";
import { IndexedDocItem, MemoryItem, ToolSchema, TraceStep } from "../../shared/types";
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconFileText,
  IconLoader,
  IconMaximize,
  IconMinimize,
  IconRefresh,
  IconSearch,
  IconTrash,
} from "../../shared/ui/Icons";

export type InspectorTab = "trace" | "tools" | "memory" | "docs";

interface CalledToolNode {
  order: number;
  name: string;
  status: string;
  duration_ms: number;
}

interface InspectorPanelProps {
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  wide: boolean;
  onToggleWide: () => void;
  selectedTrace: TraceStep[];
  tools: ToolSchema[];
  memoryNs: string;
  username: string;
  memories: MemoryItem[];
  onDeleteMemory: (id: string) => void;
  docs: IndexedDocItem[];
  onDocsUpdated: (docs: IndexedDocItem[]) => void;
  onRefreshSideData: () => void;
}

export function InspectorPanel({
  activeTab,
  onTabChange,
  wide,
  onToggleWide,
  selectedTrace,
  tools,
  memoryNs,
  username,
  memories,
  onDeleteMemory,
  docs,
  onDocsUpdated,
  onRefreshSideData,
}: InspectorPanelProps) {
  const [expandedSteps, setExpandedSteps] = useState<Record<number, boolean>>({});
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [copiedStep, setCopiedStep] = useState<number | null>(null);
  const [memoryQuery, setMemoryQuery] = useState("");
  const [syncingDocs, setSyncingDocs] = useState(false);
  const [docsLastUpdatedAt, setDocsLastUpdatedAt] = useState<number>(() => Date.now());
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  useEffect(() => {
    setExpandedSteps({});
  }, [selectedTrace]);

  useEffect(() => {
    if (activeTab !== "docs") return;
    const tickId = setInterval(() => setNowTick(Date.now()), 1000);
    const pollId = setInterval(() => {
      api
        .getDocs()
        .then((res) => {
          onDocsUpdated(res);
          setDocsLastUpdatedAt(Date.now());
        })
        .catch(() => {});
    }, 30000);
    return () => {
      clearInterval(tickId);
      clearInterval(pollId);
    };
  }, [activeTab, onDocsUpdated]);

  async function handleSyncDocs() {
    setSyncingDocs(true);
    try {
      await api.syncDocs();
      const docsRes = await api.getDocs().catch(() => []);
      onDocsUpdated(docsRes);
      setDocsLastUpdatedAt(Date.now());
    } catch (err) {
      console.error(err);
    } finally {
      setSyncingDocs(false);
    }
  }

  function handleCopyJson(stepNum: number, details: Record<string, unknown>) {
    navigator.clipboard?.writeText(JSON.stringify(details, null, 2)).then(() => {
      setCopiedStep(stepNum);
      setTimeout(() => setCopiedStep(null), 1500);
    });
  }

  const totalTraceMs = Math.round(
    selectedTrace.reduce((sum, s) => sum + (s.duration_ms || 0), 0)
  );
  const ragMatchesTotal = selectedTrace
    .filter((s) => s.node === "rag_retrieve")
    .reduce(
      (sum, s) =>
        sum + (typeof s.details?.matches_count === "number" ? s.details.matches_count : 0),
      0
    );

  const calledToolsChain: CalledToolNode[] = useMemo(
    () =>
      selectedTrace
        .filter((s) => s.node === "tool_execution")
        .map((s, idx) => ({
          order: idx + 1,
          name: String(s.details?.tool_name || "unknown"),
          status: s.status,
          duration_ms: s.duration_ms,
        })),
    [selectedTrace]
  );

  const calledToolOrdersByName = useMemo(
    () =>
      calledToolsChain.reduce<Record<string, CalledToolNode[]>>((acc, item) => {
        if (!acc[item.name]) acc[item.name] = [];
        acc[item.name].push(item);
        return acc;
      }, {}),
    [calledToolsChain]
  );

  const filteredMemories = useMemo(() => {
    const q = memoryQuery.trim().toLowerCase();
    if (!q) return memories;
    return memories.filter(
      (m) => m.text.toLowerCase().includes(q) || m.category.toLowerCase().includes(q)
    );
  }, [memories, memoryQuery]);

  const secondsSinceUpdate = Math.max(0, Math.floor((nowTick - docsLastUpdatedAt) / 1000));
  const secondsToNextPoll = Math.max(0, 30 - (secondsSinceUpdate % 30));

  return (
    <section className="inspector-panel" aria-label="Инспектор агента">
      <div className="inspector-tabs">
        <div className="segmented-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "trace"}
            className={`inspector-tab ${activeTab === "trace" ? "active" : ""}`}
            onClick={() => onTabChange("trace")}
          >
            Trace <span className="tab-count">{selectedTrace.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "tools"}
            className={`inspector-tab ${activeTab === "tools" ? "active" : ""}`}
            onClick={() => onTabChange("tools")}
          >
            Tools <span className="tab-count">{tools.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "memory"}
            className={`inspector-tab ${activeTab === "memory" ? "active" : ""}`}
            onClick={() => {
              onTabChange("memory");
              onRefreshSideData();
            }}
          >
            Память <span className="tab-count">{memories.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "docs"}
            className={`inspector-tab ${activeTab === "docs" ? "active" : ""}`}
            onClick={() => {
              onTabChange("docs");
              onRefreshSideData();
            }}
          >
            Docs <span className="tab-count">{docs.length}</span>
          </button>
        </div>

        <button
          type="button"
          className="icon-btn"
          onClick={onToggleWide}
          title={wide ? "Стандартная ширина" : "Расширить инспектор"}
          aria-label={wide ? "Стандартная ширина инспектора" : "Расширить инспектор"}
        >
          {wide ? <IconMinimize size={15} /> : <IconMaximize size={15} />}
        </button>
      </div>

      <div className="inspector-body">
        {activeTab === "trace" && (
          <>
            {selectedTrace.length > 0 && (
              <div className="stats-strip">
                <div className="stat-box">
                  <div className="stat-label">Шагов</div>
                  <div className="stat-value">{selectedTrace.length}</div>
                </div>
                <div className="stat-box">
                  <div className="stat-label">Тулов</div>
                  <div className="stat-value">{calledToolsChain.length}</div>
                </div>
                <div className="stat-box">
                  <div className="stat-label">RAG</div>
                  <div className="stat-value">{ragMatchesTotal}</div>
                </div>
                <div className="stat-box">
                  <div className="stat-label">Время</div>
                  <div className="stat-value">{totalTraceMs} ms</div>
                </div>
              </div>
            )}

            <div className="card">
              <div className="section-label">Инструменты агента</div>
              <div className="tools-grid">
                {tools.map((t) => {
                  const calls = calledToolOrdersByName[t.name] || [];
                  const wasCalled = calls.length > 0;
                  const hasFailed = calls.some((c) => c.status !== "ok");
                  return (
                    <div
                      key={t.name}
                      className={`tool-chip ${
                        wasCalled ? (hasFailed ? "failed" : "called") : ""
                      }`}
                      title={t.description}
                    >
                      {wasCalled && (
                        <span className={`order-dot ${hasFailed ? "failed" : ""}`}>
                          {calls.map((c) => `#${c.order}`).join(",")}
                        </span>
                      )}
                      <span>{t.name}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="card">
              <div className="section-label">Граф выполнения (LangGraph)</div>
              {selectedTrace.length === 0 ? (
                <p className="muted-note">
                  Отправьте сообщение или кликните по ответу ассистента слева, чтобы увидеть трассировку.
                </p>
              ) : (
                <div className="graph-flow">
                  <div className="graph-node boundary">START</div>
                  {selectedTrace.map((step) => {
                    const isTool = step.node === "tool_execution";
                    const isRag = step.node === "rag_retrieve";
                    const isLlm = step.node === "agent_llm";
                    const isOpen = Boolean(expandedSteps[step.step]);
                    const toolName = step.details?.tool_name ? String(step.details.tool_name) : "";
                    const decision = step.details?.decision ? String(step.details.decision) : "";
                    const matchesCount =
                      typeof step.details?.matches_count === "number"
                        ? step.details.matches_count
                        : null;

                    let subtitle = "";
                    if (isRag && matchesCount !== null) {
                      subtitle = `Pinecone: ${matchesCount} совп.`;
                    } else if (isLlm && decision) {
                      subtitle = decision === "tool_call" ? "вызов тула" : "финальный ответ";
                    } else if (isTool) {
                      const val = String(step.details?.validation || "");
                      subtitle = `${toolName}${val ? ` (${val})` : ""}`;
                    }

                    const nodeClass = isTool
                      ? `branch-tool ${step.status === "ok" ? "" : "err"}`
                      : isRag
                      ? "rag"
                      : isLlm
                      ? "llm"
                      : "";

                    return (
                      <div key={`graph-${step.step}`} className="graph-node-wrap">
                        <div className={`graph-connector ${isTool ? "indented" : ""}`}>
                          {isTool ? "↳" : "↓"}
                        </div>
                        <button
                          type="button"
                          className={`graph-node ${nodeClass} ${isOpen ? "expanded" : ""}`}
                          onClick={() =>
                            setExpandedSteps((prev) => ({
                              ...prev,
                              [step.step]: !prev[step.step],
                            }))
                          }
                          aria-expanded={isOpen}
                        >
                          <div className="graph-node-left">
                            {isOpen ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
                            <strong className="mono">#{step.step} {step.node}</strong>
                            {subtitle && <span className="graph-node-sub">{subtitle}</span>}
                          </div>
                          <div className="graph-node-right">
                            <span className="pill mono">{Math.round(step.duration_ms)} ms</span>
                            <span className={`badge ${step.status === "ok" ? "ok" : "err"}`}>
                              {step.status}
                            </span>
                          </div>
                        </button>

                        {isOpen && (
                          <div className="graph-step-details">
                            <div className="graph-step-details-bar">
                              <span>Детали шага #{step.step}</span>
                              <button
                                type="button"
                                className="md-copy-btn"
                                onClick={() => handleCopyJson(step.step, step.details)}
                              >
                                {copiedStep === step.step ? (
                                  <IconCheck size={12} />
                                ) : (
                                  <IconCopy size={12} />
                                )}
                                <span>{copiedStep === step.step ? "Скопировано" : "JSON"}</span>
                              </button>
                            </div>
                            <pre className="json-box">
                              {JSON.stringify(step.details, null, 2)}
                            </pre>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <div className="graph-connector">↓</div>
                  <div className="graph-node boundary">END</div>
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === "tools" &&
          (tools.length === 0 ? (
            <div className="empty-state">Нет зарегистрированных инструментов.</div>
          ) : (
            tools.map((t) => {
              const isOpen = Boolean(expandedTools[t.name]);
              const props = t.parameters?.properties || {};
              const required = t.parameters?.required || [];
              return (
                <div key={t.name} className="card">
                  <button
                    type="button"
                    className="accordion-trigger"
                    onClick={() =>
                      setExpandedTools((prev) => ({ ...prev, [t.name]: !isOpen }))
                    }
                    aria-expanded={isOpen}
                  >
                    <strong className="mono">{t.name}</strong>
                    <div className="accordion-meta">
                      <span className="badge info">{Object.keys(props).length} парам.</span>
                      {isOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                    </div>
                  </button>
                  <p className="tool-desc">{t.description}</p>
                  {isOpen && Object.keys(props).length > 0 && (
                    <div className="tool-params-list">
                      {Object.entries(props).map(([key, schema]) => (
                        <div key={key} className="tool-param-item">
                          <div className="tool-param-head">
                            <code className="mono">{key}</code>
                            <span className="pill mono">{schema.type || "any"}</span>
                            {required.includes(key) && (
                              <span className="badge err">required</span>
                            )}
                            {schema.enum && (
                              <span className="pill mono">{schema.enum.join(" | ")}</span>
                            )}
                          </div>
                          {schema.description && (
                            <div className="tool-param-desc">{schema.description}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          ))}

        {activeTab === "memory" && (
          <>
            <div className="inspector-subbar">
              <span className="muted-meta">
                Namespace: <code className="mono">{memoryNs || username}</code>
              </span>
              <button
                type="button"
                className="ghost-btn compact"
                onClick={onRefreshSideData}
              >
                <IconRefresh size={13} />
                <span>Обновить</span>
              </button>
            </div>

            {memories.length > 0 && (
              <div className="sidebar-search">
                <IconSearch size={14} className="sidebar-search-icon" />
                <input
                  type="search"
                  value={memoryQuery}
                  onChange={(e) => setMemoryQuery(e.target.value)}
                  placeholder="Фильтр фактов..."
                  aria-label="Фильтр сохранённых фактов"
                />
              </div>
            )}

            {filteredMemories.length === 0 ? (
              <div className="empty-state">
                {memoryQuery
                  ? "Ничего не найдено по запросу."
                  : `В Pinecone пока нет сохранённых фактов для ${username}.`}
              </div>
            ) : (
              filteredMemories.map((m) => (
                <div key={m.id} className="card memory-card">
                  <div className="card-header">
                    <span className="badge info">{m.category}</span>
                    <button
                      type="button"
                      className="icon-btn-xs danger"
                      onClick={() => onDeleteMemory(m.id)}
                      title="Удалить факт"
                      aria-label="Удалить факт из памяти"
                    >
                      <IconTrash size={13} />
                    </button>
                  </div>
                  <div className="memory-text">{m.text}</div>
                </div>
              ))
            )}
          </>
        )}

        {activeTab === "docs" && (
          <>
            <div className="docs-timer-bar">
              <div className="docs-timer-info">
                <div>
                  Обновлено:{" "}
                  <strong className="mono">{secondsSinceUpdate} сек. назад</strong>
                </div>
                <div className="docs-timer-sub">
                  Автообновление через <span className="mono">{secondsToNextPoll}</span> сек.
                </div>
              </div>
              <button
                type="button"
                className="ghost-btn compact"
                onClick={handleSyncDocs}
                disabled={syncingDocs}
              >
                {syncingDocs ? <IconLoader size={13} /> : <IconRefresh size={13} />}
                <span>{syncingDocs ? "Синхронизация..." : "Синхронизировать"}</span>
              </button>
            </div>

            {docs.length === 0 ? (
              <div className="empty-state">
                Положите <code className="mono">.docx</code> файлы в папку{" "}
                <code className="mono">documents/</code> — воркер автоматически проиндексирует их в
                Pinecone (<code className="mono">company_docs</code>).
              </div>
            ) : (
              docs.map((d) => (
                <div key={d.id} className="card doc-card">
                  <div className="card-header">
                    <div className="doc-name">
                      <IconFileText size={15} className="doc-icon" />
                      <strong>{d.file_name}</strong>
                    </div>
                    <span className="badge ok mono">{d.chunk_count} чанков</span>
                  </div>
                  <div className="doc-meta">
                    <span className="mono">{d.file_path}</span>
                    <span>· {d.status}</span>
                  </div>
                </div>
              ))
            )}
          </>
        )}
      </div>
    </section>
  );
}
