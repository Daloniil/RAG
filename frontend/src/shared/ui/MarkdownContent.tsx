import React, { useState } from "react";
import { IconCheck, IconCopy } from "./Icons";

interface MarkdownContentProps {
  content: string;
  onOpenTask?: (taskId: number) => void;
  onOpenUserProfile?: (username: string) => void;
}

function extractTaskIdFromUrl(url: string): number | null {
  const match = url.match(/\/board(?:\?[^#\s]*\btask=(\d+)|\/tasks\/(\d+))/i);
  if (!match) return null;
  const raw = match[1] || match[2];
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  function handleCopy() {
    navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  }

  return (
    <div className="md-code-block">
      <div className="md-code-header">
        <span>{language || "code"}</span>
        <button
          type="button"
          className="md-copy-btn"
          onClick={handleCopy}
          aria-label="Скопировать код"
        >
          {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
          <span>{copied ? "Скопировано" : "Копировать"}</span>
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(
  text: string,
  onOpenTask?: (taskId: number) => void,
  onOpenUserProfile?: (username: string) => void
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern =
    /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*|\[([^\]]+)\]\(((?:https?:\/\/[^\s)]+|\/board[^\s)]*))\)|(?:Задача|Задачу|Задачи|Задаче|Task)\s*#(\d+)|\bTASK-(\d+)\b|(?<![a-zA-Z0-9._-])@([a-zA-Z0-9_-]{2,64}))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={`b-${keyIdx++}`}>
          {renderInline(token.slice(2, -2), onOpenTask, onOpenUserProfile)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code key={`c-${keyIdx++}`} className="md-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={`i-${keyIdx++}`}>
          {renderInline(token.slice(1, -1), onOpenTask, onOpenUserProfile)}
        </em>
      );
    } else if (match[2] && match[3]) {
      const label = match[2];
      const url = match[3];
      const taskId = extractTaskIdFromUrl(url);
      if (taskId && onOpenTask) {
        nodes.push(
          <button
            key={`tlink-${keyIdx++}`}
            type="button"
            className="md-task-link"
            onClick={() => onOpenTask(taskId)}
            title={`Открыть задачу #${taskId}`}
          >
            {label}
          </button>
        );
      } else if (url.startsWith("/")) {
        nodes.push(
          <a key={`a-${keyIdx++}`} href={url} className="md-link">
            {label}
          </a>
        );
      } else {
        nodes.push(
          <a
            key={`a-${keyIdx++}`}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="md-link"
          >
            {label}
          </a>
        );
      }
    } else if (match[4] || match[5]) {
      const taskId = Number(match[4] || match[5]);
      if (onOpenTask && Number.isInteger(taskId) && taskId > 0) {
        nodes.push(
          <button
            key={`task-${keyIdx++}`}
            type="button"
            className="md-task-link"
            onClick={() => onOpenTask(taskId)}
            title={`Открыть задачу #${taskId}`}
          >
            {token}
          </button>
        );
      } else {
        nodes.push(token);
      }
    } else if (match[6]) {
      const username = match[6];
      if (onOpenUserProfile) {
        nodes.push(
          <button
            key={`user-${keyIdx++}`}
            type="button"
            className="mention-tag-btn"
            onClick={() => onOpenUserProfile(username)}
            title={`Открыть профиль @${username}`}
          >
            @{username}
          </button>
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function renderTextBlocks(
  block: string,
  blockKey: string,
  onOpenTask?: (taskId: number) => void,
  onOpenUserProfile?: (username: string) => void
): React.ReactNode[] {
  const lines = block.split("\n");
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const Tag = level === 1 ? "h3" : level === 2 ? "h4" : "h5";
      elements.push(
        <Tag key={`${blockKey}-h-${i}`} className={`md-h${level}`}>
          {renderInline(text, onOpenTask, onOpenUserProfile)}
        </Tag>
      );
      i += 1;
      continue;
    }

    if (/^\s*[-*•]\s+/.test(line)) {
      const items: React.ReactNode[] = [];
      const start = i;
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*[-*•]\s+/, "");
        items.push(
          <li key={`${blockKey}-li-${i}`}>
            {renderInline(itemText, onOpenTask, onOpenUserProfile)}
          </li>
        );
        i += 1;
      }
      elements.push(
        <ul key={`${blockKey}-ul-${start}`} className="md-list">
          {items}
        </ul>
      );
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: React.ReactNode[] = [];
      const start = i;
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*\d+\.\s+/, "");
        items.push(
          <li key={`${blockKey}-oli-${i}`}>
            {renderInline(itemText, onOpenTask, onOpenUserProfile)}
          </li>
        );
        i += 1;
      }
      elements.push(
        <ol key={`${blockKey}-ol-${start}`} className="md-list ordered">
          {items}
        </ol>
      );
      continue;
    }

    const paraLines: string[] = [];
    const start = i;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    elements.push(
      <p key={`${blockKey}-p-${start}`} className="md-p">
        {paraLines.map((pl, idx) => (
          <React.Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInline(pl, onOpenTask, onOpenUserProfile)}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return elements;
}

export function MarkdownContent({
  content,
  onOpenTask,
  onOpenUserProfile,
}: MarkdownContentProps) {
  if (!content) return null;

  const segments: Array<{ type: "text" | "code"; value: string; lang?: string }> = [];
  const fenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: "text", value: content.slice(lastIndex, match.index) });
    }
    segments.push({
      type: "code",
      lang: match[1] || "",
      value: match[2].replace(/\n$/, ""),
    });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < content.length) {
    segments.push({ type: "text", value: content.slice(lastIndex) });
  }

  return (
    <div className="md-content">
      {segments.map((seg, idx) =>
        seg.type === "code" ? (
          <CodeBlock key={`code-${idx}`} language={seg.lang || ""} code={seg.value} />
        ) : (
          <React.Fragment key={`txt-${idx}`}>
            {renderTextBlocks(seg.value, `b-${idx}`, onOpenTask, onOpenUserProfile)}
          </React.Fragment>
        )
      )}
    </div>
  );
}
