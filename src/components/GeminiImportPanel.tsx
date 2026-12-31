"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ClipboardPaste,
  ExternalLink,
  Image as ImageIcon,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import type { GroundingSource } from "@/components/types";

export interface GeminiImportPayload {
  rawText?: string;
  image?: { mimeType: string; base64Data: string };
}

export interface GeminiMetaInfo {
  model?: string;
  mode?: "search" | "paste" | "image";
  sources?: GroundingSource[];
  warnings?: string[];
}

interface GeminiImportPanelProps {
  title: string;
  subtitle: string;
  searchButtonLabel: string;
  pastePlaceholder: string;
  busy: boolean;
  meta: GeminiMetaInfo | null;
  onRunSearch: () => Promise<void>;
  onRunParse: (payload: GeminiImportPayload) => Promise<void>;
  extraActions?: React.ReactNode;
}

export function GeminiImportPanel({
  title,
  subtitle,
  searchButtonLabel,
  pastePlaceholder,
  busy,
  meta,
  onRunSearch,
  onRunParse,
  extraActions,
}: GeminiImportPanelProps) {
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [rawText, setRawText] = useState("");
  const [imagePreview, setImagePreview] = useState<{
    name: string;
    mimeType: string;
    base64Data: string;
    dataUrl: string;
  } | null>(null);

  function readImageFile(file: File) {
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const commaIdx = dataUrl.indexOf(",");
      if (commaIdx === -1) return;
      const base64Data = dataUrl.slice(commaIdx + 1);
      setImagePreview({
        name: file.name || "pasted-screenshot.png",
        mimeType: file.type || "image/png",
        base64Data,
        dataUrl,
      });
    };
    reader.readAsDataURL(file);
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          readImageFile(file);
          return;
        }
      }
    }
  }

  async function handleParseSubmit() {
    if (!rawText.trim() && !imagePreview) return;
    await onRunParse({
      rawText: rawText.trim() || undefined,
      image: imagePreview
        ? { mimeType: imagePreview.mimeType, base64Data: imagePreview.base64Data }
        : undefined,
    });
  }

  return (
    <div
      style={{
        border: "1px solid var(--accent-pitch-border)",
        background: "#f6fbf8",
        borderRadius: "var(--radius-md)",
        padding: 16,
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 700, fontSize: 14.5 }}>
            <Sparkles size={16} color="var(--accent-pitch)" />
            <span>{title}</span>
            {meta?.model && (
              <span className="badge badge-neutral" style={{ fontSize: 10.5 }}>
                {meta.model}
              </span>
            )}
          </div>
          <div className="surface-caption" style={{ marginTop: 2 }}>
            {subtitle}
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={onRunSearch}
          >
            <Search size={14} />
            {searchButtonLabel}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() => setShowPasteBox((v) => !v)}
          >
            <ClipboardPaste size={14} />
            {showPasteBox ? "Hide Paste / Screenshot" : "Paste Text or Screenshot"}
          </button>
          {extraActions}
        </div>
      </div>

      {showPasteBox && (
        <div
          style={{
            borderTop: "1px solid var(--accent-pitch-border)",
            paddingTop: 12,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <textarea
            className="input"
            rows={4}
            placeholder={pastePlaceholder}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            onPaste={handlePaste}
            disabled={busy}
            style={{ resize: "vertical", fontFamily: "var(--font-sans)", fontSize: 13 }}
          />

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <label className="btn btn-secondary btn-sm" style={{ cursor: "pointer" }}>
                <ImageIcon size={14} />
                Upload Screenshot
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  style={{ display: "none" }}
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) readImageFile(f);
                    e.target.value = "";
                  }}
                />
              </label>

              {imagePreview ? (
                <span className="badge badge-green" style={{ gap: 6 }}>
                  <ImageIcon size={12} />
                  {imagePreview.name}
                  <button
                    type="button"
                    aria-label="Remove screenshot"
                    onClick={() => setImagePreview(null)}
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      display: "inline-flex",
                      color: "inherit",
                    }}
                  >
                    <X size={12} />
                  </button>
                </span>
              ) : (
                <span className="surface-caption" style={{ fontSize: 12 }}>
                  Tip: you can also press Ctrl+V / Cmd+V directly in the text box to paste a screenshot.
                </span>
              )}
            </div>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || (!rawText.trim() && !imagePreview)}
              onClick={handleParseSubmit}
            >
              <Sparkles size={14} />
              Parse into Draft
            </button>
          </div>
        </div>
      )}

      {meta?.warnings && meta.warnings.length > 0 && (
        <div
          style={{
            background: "var(--accent-gold-soft)",
            border: "1px solid var(--accent-gold-border)",
            color: "#7c5107",
            borderRadius: "var(--radius-sm)",
            padding: "8px 12px",
            fontSize: 12.5,
            display: "flex",
            flexDirection: "column",
            gap: 4,
          }}
        >
          {meta.warnings.map((w, i) => (
            <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
              <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {meta?.sources && meta.sources.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, fontSize: 12 }}>
          <span style={{ color: "var(--ink-muted)", fontWeight: 600 }}>Sources:</span>
          {meta.sources.slice(0, 6).map((src, idx) => (
            <a
              key={idx}
              href={src.url}
              target="_blank"
              rel="noreferrer"
              className="badge badge-blue"
              style={{ textDecoration: "none", maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              title={src.url}
            >
              <ExternalLink size={10} />
              {src.title}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
