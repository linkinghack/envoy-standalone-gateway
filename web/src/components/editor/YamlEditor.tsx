import React, { useMemo, useRef } from "react";
import { parseDocument } from "yaml";
import { AlertCircle, CheckCircle2, Copy } from "lucide-react";
import type { Diagnostic } from "@/api/types";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";

interface YamlEditorProps {
  value: string;
  onChange?: (next: string) => void;
  readOnly?: boolean;
  label?: string;
  minHeightClass?: string;
  diagnostics?: Diagnostic[];
  validateYamlSyntax?: boolean;
  ariaLabel?: string;
}

export function YamlEditor({
  value,
  onChange,
  readOnly = false,
  label,
  minHeightClass = "min-h-[360px]",
  diagnostics = [],
  validateYamlSyntax = true,
  ariaLabel = "YAML 编辑器",
}: YamlEditorProps) {
  const toast = useToast();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const lines = useMemo(() => {
    const count = Math.max(1, value.split("\n").length);
    return Array.from({ length: count }, (_, idx) => idx + 1);
  }, [value]);

  const syntaxError = useMemo(() => {
    if (!validateYamlSyntax || !value.trim()) return null;
    try {
      const doc = parseDocument(value);
      if (doc.errors.length > 0) {
        return doc.errors[0].message;
      }
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : "YAML 语法错误";
    }
  }, [value, validateYamlSyntax]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly || !onChange) return;
    if (e.key === "Tab") {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${value.slice(0, start)}  ${value.slice(end)}`;
      onChange(next);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
        }
      });
    }
  };

  const handleScroll = () => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("已复制到剪贴板");
    } catch {
      toast.error("复制失败");
    }
  };

  return (
    <div className="border border-line rounded-[8px] overflow-hidden bg-rail text-slate-100 flex flex-col">
      <div className="px-3.5 py-2 bg-rail-subtle border-b border-rail-line flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          {label && <span className="font-mono text-slate-300 truncate">{label}</span>}
          {validateYamlSyntax && (
            syntaxError ? (
              <span className="inline-flex items-center gap-1 text-red-400">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">语法异常</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>YAML 语法正常</span>
              </span>
            )
          )}
        </div>
        <div className="flex items-center gap-2 text-slate-400 shrink-0">
          <span className="font-mono tabular-nums">{lines.length} 行</span>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-[5px] hover:bg-rail-line text-slate-300 cursor-pointer"
          >
            <Copy className="h-3 w-3" />
            <span>复制</span>
          </button>
        </div>
      </div>

      <div className={cn("relative flex font-mono text-[13px] leading-6", minHeightClass)}>
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="w-11 py-3 pr-2.5 text-right select-none bg-rail-subtle/50 text-slate-500 border-r border-rail-line overflow-hidden shrink-0 tabular-nums"
        >
          {lines.map((n) => (
            <div key={n}>{n}</div>
          ))}
        </div>
        <textarea
          ref={textareaRef}
          aria-label={ariaLabel}
          value={value}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onChange={(e) => onChange?.(e.target.value)}
          onKeyDown={handleKeyDown}
          onScroll={handleScroll}
          className={cn(
            "flex-1 w-full py-3 px-3.5 bg-transparent text-slate-100 resize-y focus:outline-none whitespace-pre overflow-auto",
            minHeightClass,
            readOnly && "cursor-default text-slate-200",
          )}
        />
      </div>

      {(syntaxError || diagnostics.length > 0) && (
        <div className="border-t border-rail-line bg-rail-subtle px-3.5 py-2.5 space-y-1.5 text-xs">
          {syntaxError && (
            <div className="flex items-start gap-2 text-red-300">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-red-400" />
              <span className="font-mono break-all">{syntaxError}</span>
            </div>
          )}
          {diagnostics.map((diag, idx) => (
            <div
              key={`${diag.stage}-${idx}`}
              className={cn(
                "flex items-start gap-2",
                diag.severity === "warning" ? "text-amber-300" : "text-red-300",
              )}
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <span className="font-mono text-slate-400 mr-1.5">[{diag.stage}]</span>
                {diag.source && typeof diag.source.path === "string" && (
                  <span className="font-mono text-sky-300 mr-1.5">{diag.source.path}</span>
                )}
                <span>{diag.message}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
