import React, { useEffect, useRef, useState } from "react";
import { api } from "../../shared/api/client";
import {
  IconClose,
  IconImage,
  IconLoader,
  IconMic,
  IconSend,
  IconSparkles,
  IconStop,
  IconTrash,
} from "../../shared/ui/Icons";
import { MarkdownContent } from "../../shared/ui/MarkdownContent";
import { ChatAttachment, ChatMessage } from "../../shared/types";
import { prepareAndUploadPhotos } from "../../shared/lib/media";
import { ActiveVoiceRecorder, startWhisperVoiceRecorder } from "../../shared/lib/voiceRecorder";

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionResultEvent {
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionInstance) | null {
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

interface FloatingAiBubbleProps {
  onProfileUpdated?: () => void;
  onOpenTask?: (taskId: number) => void;
  onOpenUserProfile?: (username: string) => void;
}

export function FloatingAiBubble({
  onProfileUpdated,
  onOpenTask,
  onOpenUserProfile,
}: FloatingAiBubbleProps) {
  const [open, setOpen] = useState(false);
  const [sessionChatId, setSessionChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [panelSize, setPanelSize] = useState<{ width: number; height: number }>({
    width: 400,
    height: 500,
  });
  const [panelPos, setPanelPos] = useState<{ x: number; y: number } | null>(null);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const whisperRecorderRef = useRef<ActiveVoiceRecorder | null>(null);
  const voiceBaseInputRef = useRef<string>("");
  const speechSupported =
    Boolean(getSpeechRecognitionCtor()) ||
    Boolean(typeof navigator !== "undefined" && navigator.mediaDevices);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, open]);

  useEffect(() => {
    if (!open && !lightboxUrl) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (lightboxUrl) {
        setLightboxUrl(null);
      } else if (open) {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, lightboxUrl]);

  function handleResetSession() {
    setSessionChatId(null);
    setMessages([]);
    setPendingAttachments([]);
    setError(null);
  }

  async function handleAttachPhotos(fileList: FileList | File[]) {
    setError(null);
    setUploadingPhotos(true);
    try {
      const { attachments, warning } = await prepareAndUploadPhotos(
        fileList,
        pendingAttachments.length,
        10
      );
      if (warning) setError(warning);
      setPendingAttachments((prev) => [...prev, ...attachments].slice(0, 10));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка загрузки фото");
    } finally {
      setUploadingPhotos(false);
    }
  }

  async function toggleVoiceInput() {
    if (isRecording && whisperRecorderRef.current) {
      const rec = whisperRecorderRef.current;
      whisperRecorderRef.current = null;
      setIsRecording(false);
      setIsTranscribing(true);
      try {
        const text = await rec.stopAndTranscribe();
        if (text) {
          setInput((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Ошибка распознавания Whisper");
      } finally {
        setIsTranscribing(false);
      }
      return;
    }

    if (isRecording && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsRecording(false);
      return;
    }

    if (typeof navigator !== "undefined" && navigator.mediaDevices && typeof MediaRecorder !== "undefined") {
      setError(null);
      try {
        const rec = await startWhisperVoiceRecorder();
        whisperRecorderRef.current = rec;
        setIsRecording(true);
        return;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Нет доступа к микрофону");
        return;
      }
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError("Голосовой ввод не поддерживается в этом браузере.");
      return;
    }

    setError(null);
    voiceBaseInputRef.current = input.trim() ? `${input.trim()} ` : "";

    const recognition = new Ctor();
    recognition.lang = "ru-RU";
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
      }
      setInput(`${voiceBaseInputRef.current}${transcript}`);
    };

    recognition.onerror = (event) => {
      if (event.error !== "aborted") {
        setError(`Ошибка голосового ввода: ${event.error}`);
      }
      setIsRecording(false);
    };

    recognition.onend = () => {
      setIsRecording(false);
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;
    setIsRecording(true);
    recognition.start();
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (whisperRecorderRef.current) {
      whisperRecorderRef.current.cancel();
      whisperRecorderRef.current = null;
      setIsRecording(false);
    }
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      recognitionRef.current = null;
      voiceBaseInputRef.current = "";
      setIsRecording(false);
      try {
        rec.stop();
      } catch {
        // ignore if already stopped
      }
    }
    const text = input.trim();
    if ((!text && pendingAttachments.length === 0) || sending) return;

    setError(null);
    setInput("");
    setSending(true);

    const currentAttachments = [...pendingAttachments];
    setPendingAttachments([]);

    const tempId = `temp-ephemeral-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: tempId,
        chat_id: sessionChatId || "",
        role: "user",
        content: text,
        attachments: currentAttachments,
        created_at: new Date().toISOString(),
      },
    ]);

    try {
      let chatId = sessionChatId;
      if (!chatId) {
        const created = await api.createChat("Быстрый AI-чат", "ephemeral");
        chatId = created.id;
        setSessionChatId(chatId);
      }

      const resp = await api.sendMessage(chatId, text, null, currentAttachments);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== tempId),
        resp.user_message,
        resp.assistant_message,
      ]);
      if (resp.profile_updated) {
        onProfileUpdated?.();
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setError(err instanceof Error ? err.message : "Ошибка отправки");
      setInput(text);
      setPendingAttachments(currentAttachments);
    } finally {
      setSending(false);
    }
  }

  function startDrag(e: React.PointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest("button")) return;
    if (!panelRef.current) return;
    e.preventDefault();

    const rect = panelRef.current.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const originX = rect.left;
    const originY = rect.top;

    function onMove(ev: PointerEvent) {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const maxX = Math.max(12, window.innerWidth - rect.width - 12);
      const maxY = Math.max(12, window.innerHeight - rect.height - 12);
      setPanelPos({
        x: Math.min(Math.max(12, originX + dx), maxX),
        y: Math.min(Math.max(12, originY + dy), maxY),
      });
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startResize(
    edge: "nw" | "n" | "w" | "se" | "e" | "s",
    e: React.PointerEvent<HTMLDivElement>
  ) {
    if (!panelRef.current) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = panelRef.current.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const origLeft = rect.left;
    const origTop = rect.top;
    const origW = rect.width;
    const origH = rect.height;

    const minW = 320;
    const minH = 360;
    const maxW = Math.max(minW, window.innerWidth - 24);
    const maxH = Math.max(minH, window.innerHeight - 24);

    function onMove(ev: PointerEvent) {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      let nextW = origW;
      let nextH = origH;
      let nextX = origLeft;
      let nextY = origTop;

      if (edge === "e" || edge === "se") {
        nextW = Math.min(Math.max(minW, origW + dx), maxW);
      }
      if (edge === "s" || edge === "se") {
        nextH = Math.min(Math.max(minH, origH + dy), maxH);
      }
      if (edge === "w" || edge === "nw") {
        const clampedW = Math.min(Math.max(minW, origW - dx), origLeft + origW - 12);
        nextW = Math.min(clampedW, maxW);
        nextX = origLeft + (origW - nextW);
      }
      if (edge === "n" || edge === "nw") {
        const clampedH = Math.min(Math.max(minH, origH - dy), origTop + origH - 12);
        nextH = Math.min(clampedH, maxH);
        nextY = origTop + (origH - nextH);
      }

      setPanelSize({ width: Math.round(nextW), height: Math.round(nextH) });
      if (panelPos !== null || edge === "w" || edge === "n" || edge === "nw") {
        setPanelPos({
          x: Math.min(Math.max(12, Math.round(nextX)), Math.max(12, window.innerWidth - nextW - 12)),
          y: Math.min(Math.max(12, Math.round(nextY)), Math.max(12, window.innerHeight - nextH - 12)),
        });
      }
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  return (
    <>
      <div className="floating-ai-root">
        {open && (
          <div
            ref={panelRef}
            className="floating-ai-panel"
            style={{
              width: panelSize.width,
              height: panelSize.height,
              ...(panelPos
                ? {
                    position: "fixed",
                    left: panelPos.x,
                    top: panelPos.y,
                    right: "auto",
                    bottom: "auto",
                  }
                : {}),
            }}
            role="dialog"
            aria-label="Быстрый AI помощник"
            onDragOver={(e) => {
              if (Array.from(e.dataTransfer.types).includes("Files")) {
                e.preventDefault();
                setIsDraggingFiles(true);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setIsDraggingFiles(false);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFiles(false);
              if (e.dataTransfer.files?.length) {
                handleAttachPhotos(e.dataTransfer.files);
              }
            }}
          >
            {isDraggingFiles && (
              <div className="drop-overlay compact-drop" aria-hidden="true">
                <div className="drop-overlay-box">
                  <IconImage size={22} />
                  <span>Отпустите изображение</span>
                </div>
              </div>
            )}

            <div
              className="floating-ai-resize-handle resize-nw"
              onPointerDown={(e) => startResize("nw", e)}
              title="Изменить размер"
            />
            <div
              className="floating-ai-resize-handle resize-n"
              onPointerDown={(e) => startResize("n", e)}
            />
            <div
              className="floating-ai-resize-handle resize-w"
              onPointerDown={(e) => startResize("w", e)}
            />
            <div
              className="floating-ai-resize-handle resize-se"
              onPointerDown={(e) => startResize("se", e)}
              title="Изменить размер"
            />

            <div
              className="floating-ai-header draggable"
              onPointerDown={startDrag}
              title="Перетащите, чтобы переместить окно"
            >
              <div className="floating-ai-title">
                <IconSparkles size={15} className="accent-icon" />
                <strong>AI Помощник</strong>
                <span className="pill">сессия</span>
              </div>
              <div className="floating-ai-header-actions">
                {messages.length > 0 && (
                  <button
                    type="button"
                    className="icon-btn-xs"
                    onClick={handleResetSession}
                    title="Очистить сессию"
                    aria-label="Очистить быструю сессию"
                  >
                    <IconTrash size={13} />
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn-xs"
                  onClick={() => setOpen(false)}
                  title="Свернуть"
                  aria-label="Свернуть AI помощник"
                >
                  <IconClose size={15} />
                </button>
              </div>
            </div>

            <div className="floating-ai-messages">
              {messages.length === 0 ? (
                <div className="floating-ai-empty">
                  <p>
                    Быстрый чат на текущую сессию. Спросите про задачи, статусы, исполнителей
                    или прикрепите скриншот (Ctrl+V / перетаскивание).
                  </p>
                </div>
              ) : (
                messages.map((m) => (
                  <div key={m.id} className={`msg ${m.role} compact-msg`}>
                    {m.attachments && m.attachments.length > 0 && (
                      <div className="msg-attachments-grid compact-att-grid">
                        {m.attachments.map((att, idx) => (
                          <img
                            key={`${att.sha256}-${idx}`}
                            src={att.url}
                            alt="Вложение"
                            className="msg-att-img compact-att-img"
                            onClick={() => setLightboxUrl(att.url)}
                          />
                        ))}
                      </div>
                    )}
                    {m.content &&
                      (m.role === "assistant" ? (
                        <MarkdownContent
                          content={m.content}
                          onOpenTask={onOpenTask}
                          onOpenUserProfile={onOpenUserProfile}
                        />
                      ) : (
                        <div className="msg-plain-text">{m.content}</div>
                      ))}
                  </div>
                ))
              )}
              {sending && (
                <div className="msg assistant compact-msg">
                  <div className="typing-dots" aria-label="Агент печатает">
                    <span />
                    <span />
                    <span />
                  </div>
                </div>
              )}
              <div ref={endRef} />
            </div>

            {error && (
              <div className="error-banner compact-banner" role="alert">
                <span>{error}</span>
                <button
                  type="button"
                  className="icon-btn-xs"
                  onClick={() => setError(null)}
                  aria-label="Скрыть ошибку"
                >
                  <IconClose size={12} />
                </button>
              </div>
            )}

            {pendingAttachments.length > 0 && (
              <div className="floating-ai-attachments">
                {pendingAttachments.map((att, idx) => (
                  <div key={`${att.sha256}-${idx}`} className="att-thumb-wrap compact-thumb">
                    <img src={att.url} alt="Предпросмотр" />
                    {att.cached && (
                      <span className="att-cached-badge" title="Найдено в S3-кэше">
                        S3
                      </span>
                    )}
                    <button
                      type="button"
                      className="att-remove-btn"
                      onClick={() =>
                        setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))
                      }
                      title="Убрать фото"
                      aria-label="Убрать фото"
                    >
                      <IconClose size={10} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form className="floating-ai-input" onSubmit={handleSend}>
              <input
                ref={photoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="sr-only"
                onChange={(e) => {
                  if (e.target.files) handleAttachPhotos(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                className="composer-icon-btn"
                onClick={() => photoInputRef.current?.click()}
                disabled={sending || uploadingPhotos || pendingAttachments.length >= 10}
                title={`Прикрепить картинку (${pendingAttachments.length}/10)`}
                aria-label="Прикрепить картинку"
              >
                {uploadingPhotos ? <IconLoader size={15} /> : <IconImage size={15} />}
              </button>
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={(e) => {
                  const files = Array.from(e.clipboardData.files).filter((f) =>
                    f.type.startsWith("image/")
                  );
                  if (files.length > 0) {
                    e.preventDefault();
                    handleAttachPhotos(files);
                  }
                }}
                placeholder={isRecording ? "Говорите..." : "Спросить AI или вставить фото..."}
                disabled={sending}
                aria-label="Сообщение для быстрого AI-чата"
                autoFocus
              />
              <button
                type="button"
                className={`composer-icon-btn ${isRecording ? "recording" : ""}`}
                onClick={toggleVoiceInput}
                disabled={sending || isTranscribing || !speechSupported}
                title={
                  !speechSupported
                    ? "Запись голоса не поддерживается в этом браузере"
                    : isTranscribing
                    ? "Распознавание речи через Whisper..."
                    : isRecording
                    ? "Остановить запись"
                    : "Голосовой ввод (Whisper)"
                }
                aria-label={isRecording ? "Остановить запись" : "Голосовой ввод"}
              >
                {isTranscribing ? (
                  <IconLoader size={14} />
                ) : isRecording ? (
                  <IconStop size={14} />
                ) : (
                  <IconMic size={15} />
                )}
              </button>
              <button
                type="submit"
                className="primary-btn icon-only"
                disabled={
                  sending ||
                  uploadingPhotos ||
                  (!input.trim() && pendingAttachments.length === 0)
                }
                aria-label="Отправить"
              >
                <IconSend size={14} />
              </button>
            </form>
          </div>
        )}

        <button
          type="button"
          className={`floating-ai-fab ${open ? "open" : ""}`}
          onClick={() => setOpen((v) => !v)}
          title="Быстрый AI-чат на одну сессию"
          aria-expanded={open}
        >
          <IconSparkles size={16} />
          <span>AI Помощник</span>
        </button>
      </div>

      {lightboxUrl && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Просмотр изображения"
          onClick={() => setLightboxUrl(null)}
        >
          <div className="lightbox-wrap" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="lightbox-close"
              onClick={() => setLightboxUrl(null)}
              aria-label="Закрыть просмотр"
            >
              <IconClose size={18} />
            </button>
            <img src={lightboxUrl} alt="Просмотр вложения" className="lightbox-img" />
          </div>
        </div>
      )}
    </>
  );
}
