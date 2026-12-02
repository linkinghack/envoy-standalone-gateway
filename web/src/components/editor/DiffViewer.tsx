import type { FileDiff, ResourceChange } from "@/api/types";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

export function UnifiedPatchBlock({ patch }: { patch: string }) {
  if (!patch.trim()) {
    return <p className="text-sm text-muted py-4 text-center">无文本变更</p>;
  }
  const lines = patch.split("\n");
  return (
    <div className="border border-line rounded-[8px] overflow-x-auto bg-rail font-mono text-xs leading-5">
      <div className="py-2 min-w-max">
        {lines.map((line, index) => {
          const isAdd = line.startsWith("+") && !line.startsWith("+++");
          const isDel = line.startsWith("-") && !line.startsWith("---");
          const isHunk = line.startsWith("@@") || line.startsWith("# ");
          return (
            <div
              key={index}
              className={cn(
                "px-3.5 whitespace-pre",
                isAdd && "bg-emerald-950/70 text-emerald-300",
                isDel && "bg-red-950/70 text-red-300",
                isHunk && "bg-slate-800/80 text-sky-300 font-medium",
                !isAdd && !isDel && !isHunk && "text-slate-300",
              )}
            >
              {line || " "}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SourceDiffList({ files }: { files: FileDiff[] }) {
  const changed = files.filter((f) => f.status !== "unchanged");
  if (changed.length === 0) {
    return (
      <div className="border border-line rounded-[8px] p-6 text-center text-sm text-muted bg-surface-subtle">
        与对比基线相比无源文件变更
      </div>
    );
  }
  const toneMap: Record<FileDiff["status"], "healthy" | "danger" | "warning" | "neutral"> = {
    added: "healthy",
    removed: "danger",
    changed: "warning",
    unchanged: "neutral",
  };
  const labelMap: Record<FileDiff["status"], string> = {
    added: "新增",
    removed: "删除",
    changed: "修改",
    unchanged: "未变更",
  };

  return (
    <div className="space-y-3">
      {changed.map((file) => (
        <div key={file.path} className="border border-line rounded-[8px] overflow-hidden bg-surface">
          <div className="px-4 py-2.5 bg-surface-subtle border-b border-line flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-medium text-ink">{file.path}</span>
            <Badge tone={toneMap[file.status]}>{labelMap[file.status]}</Badge>
          </div>
          {file.patch ? (
            <div className="p-2 bg-rail">
              <UnifiedPatchBlock patch={file.patch} />
            </div>
          ) : (
            <div className="px-4 py-3 text-xs text-muted">无补丁详情</div>
          )}
        </div>
      ))}
    </div>
  );
}

export function ResourceDiffList({ changes }: { changes: ResourceChange[] }) {
  if (changes.length === 0) {
    return (
      <div className="border border-line rounded-[8px] p-6 text-center text-sm text-muted bg-surface-subtle">
        编译后的 Envoy 资源与生效版本一致，无资源变更
      </div>
    );
  }
  const toneMap: Record<ResourceChange["status"], "healthy" | "danger" | "warning"> = {
    added: "healthy",
    removed: "danger",
    changed: "warning",
  };
  const labelMap: Record<ResourceChange["status"], string> = {
    added: "新增资源",
    removed: "移除资源",
    changed: "变更资源",
  };

  return (
    <div className="space-y-2.5">
      {changes.map((change, idx) => (
        <details
          key={`${change.kind}-${change.name}-${idx}`}
          className="border border-line rounded-[8px] bg-surface group"
        >
          <summary className="px-4 py-3 flex items-center justify-between gap-3 cursor-pointer select-none list-none hover:bg-surface-subtle">
            <div className="flex items-center gap-2.5 min-w-0">
              <Badge tone="neutral" mono>
                {change.kind}
              </Badge>
              <span className="font-mono text-sm font-medium text-ink truncate">{change.name}</span>
            </div>
            <Badge tone={toneMap[change.status]}>{labelMap[change.status]}</Badge>
          </summary>
          <div className="border-t border-line p-4 grid grid-cols-1 lg:grid-cols-2 gap-3 bg-surface-subtle/50">
            <div>
              <div className="text-[11px] font-mono uppercase text-muted mb-1.5">变更前 (Before)</div>
              <pre className="p-3 rounded-[6px] bg-rail text-slate-200 text-xs font-mono overflow-x-auto max-h-72">
                {change.before ? JSON.stringify(change.before, null, 2) : "— (不存在)"}
              </pre>
            </div>
            <div>
              <div className="text-[11px] font-mono uppercase text-muted mb-1.5">变更后 (After)</div>
              <pre className="p-3 rounded-[6px] bg-rail text-slate-200 text-xs font-mono overflow-x-auto max-h-72">
                {change.after ? JSON.stringify(change.after, null, 2) : "— (已移除)"}
              </pre>
            </div>
          </div>
        </details>
      ))}
    </div>
  );
}
