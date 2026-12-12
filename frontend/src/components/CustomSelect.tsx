import React, { useEffect, useRef, useState } from "react";
import { IconCheck, IconChevronDown } from "./Icons";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  dotColor?: string;
  avatarUrl?: string | null;
  avatarText?: string;
  icon?: React.ReactNode;
}

interface CustomSelectProps<T extends string = string> {
  id?: string;
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  ariaLabel?: string;
  prefixIcon?: React.ReactNode;
  compact?: boolean;
  align?: "left" | "right";
  className?: string;
}

export function CustomSelect<T extends string = string>({
  id,
  value,
  options,
  onChange,
  placeholder = "Выберите...",
  ariaLabel,
  prefixIcon,
  compact = false,
  align = "left",
  className = "",
}: CustomSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const selectedOption = options.find((o) => o.value === value) || null;

  useEffect(() => {
    if (!open) return;
    const currentIdx = Math.max(
      0,
      options.findIndex((o) => o.value === value)
    );
    setHighlightIdx(currentIdx);

    function handleMouseDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlightIdx((i) => (i + 1) % options.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlightIdx((i) => (i - 1 + options.length) % options.length);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const opt = options[highlightIdx];
        if (opt) {
          onChange(opt.value);
          setOpen(false);
        }
      }
    }

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open, options, value, highlightIdx, onChange]);

  function renderVisual(opt: SelectOption<T>) {
    if (opt.dotColor) {
      return (
        <span
          className="cselect-dot"
          style={{ background: opt.dotColor }}
          aria-hidden="true"
        />
      );
    }
    if (opt.avatarUrl || opt.avatarText) {
      return (
        <span className="mini-avatar" aria-hidden="true">
          {opt.avatarUrl ? <img src={opt.avatarUrl} alt="" /> : opt.avatarText}
        </span>
      );
    }
    if (opt.icon) {
      return <span className="cselect-opt-icon">{opt.icon}</span>;
    }
    return null;
  }

  return (
    <div
      ref={rootRef}
      className={`cselect-root ${open ? "open" : ""} ${compact ? "compact" : ""} ${className}`}
    >
      <button
        id={id}
        type="button"
        className="cselect-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
      >
        <span className="cselect-trigger-content">
          {prefixIcon && <span className="cselect-prefix-icon">{prefixIcon}</span>}
          {selectedOption ? (
            <>
              {renderVisual(selectedOption)}
              <span className="cselect-label">{selectedOption.label}</span>
            </>
          ) : (
            <span className="cselect-placeholder">{placeholder}</span>
          )}
        </span>
        <IconChevronDown size={14} className={`cselect-chevron ${open ? "rotated" : ""}`} />
      </button>

      {open && (
        <div
          className={`cselect-menu align-${align}`}
          role="listbox"
          aria-label={ariaLabel}
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isHighlighted = idx === highlightIdx;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`cselect-option ${isSelected ? "selected" : ""} ${
                  isHighlighted ? "highlighted" : ""
                }`}
                onMouseEnter={() => setHighlightIdx(idx)}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                <span className="cselect-option-main">
                  {renderVisual(opt)}
                  <span className="cselect-option-text">
                    <span>{opt.label}</span>
                    {opt.description && (
                      <span className="cselect-option-desc">{opt.description}</span>
                    )}
                  </span>
                </span>
                {isSelected && <IconCheck size={14} className="cselect-check" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
