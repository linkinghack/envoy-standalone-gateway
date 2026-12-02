import { useMemo } from "react";
import type { SeriesView } from "@/api/types";

interface TimeSeriesChartProps {
  series: SeriesView[];
  title: string;
  unit?: string;
  height?: number;
}

const LINE_COLORS = ["#2563eb", "#0f9f8c", "#d97706", "#dc2626", "#7c3aed"];

function formatAxisTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function TimeSeriesChart({
  series,
  title,
  unit = "",
  height = 220,
}: TimeSeriesChartProps) {
  const width = 720;
  const padLeft = 52;
  const padRight = 20;
  const padTop = 18;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const computed = useMemo(() => {
    const allTimes: number[] = [];
    const allValues: number[] = [];
    for (const s of series) {
      for (const pt of s.points) {
        const t = new Date(pt.at).getTime();
        if (!Number.isNaN(t)) allTimes.push(t);
        if (pt.value !== null && Number.isFinite(pt.value)) allValues.push(pt.value);
      }
    }
    if (allTimes.length === 0 || allValues.length === 0) {
      return null;
    }
    const minT = Math.min(...allTimes);
    const maxT = Math.max(...allTimes);
    const spanT = Math.max(1, maxT - minT);
    const maxV = Math.max(1, ...allValues) * 1.1;

    const toX = (t: number) => padLeft + ((t - minT) / spanT) * plotW;
    const toY = (v: number) => padTop + plotH - (v / maxV) * plotH;

    const paths = series.map((s, sIdx) => {
      const segments: string[] = [];
      let currentSeg: string[] = [];
      for (const pt of s.points) {
        const t = new Date(pt.at).getTime();
        if (pt.value === null || !Number.isFinite(pt.value) || Number.isNaN(t)) {
          if (currentSeg.length > 0) {
            segments.push(currentSeg.join(" "));
            currentSeg = [];
          }
          continue;
        }
        const x = toX(t).toFixed(1);
        const y = toY(pt.value).toFixed(1);
        currentSeg.push(`${currentSeg.length === 0 ? "M" : "L"} ${x} ${y}`);
      }
      if (currentSeg.length > 0) {
        segments.push(currentSeg.join(" "));
      }
      const resetX =
        s.resetAt && !Number.isNaN(new Date(s.resetAt).getTime())
          ? toX(new Date(s.resetAt).getTime())
          : null;
      return {
        label: `${s.key.name} · ${s.key.metric}`,
        color: LINE_COLORS[sIdx % LINE_COLORS.length],
        segments,
        resetX,
      };
    });

    const yTicks = [0, 0.5, 1].map((ratio) => ({
      value: maxV * ratio,
      y: padTop + plotH - ratio * plotH,
    }));

    const xTicks = [minT, minT + spanT / 2, maxT].map((t) => ({
      label: formatAxisTime(new Date(t).toISOString()),
      x: toX(t),
    }));

    return { paths, yTicks, xTicks };
  }, [series, plotW, plotH]);

  return (
    <div className="border border-line rounded-[8px] bg-surface p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        <div className="flex items-center gap-3 flex-wrap text-xs">
          {series.slice(0, 5).map((s, idx) => (
            <span key={`${s.key.dim}-${s.key.name}-${s.key.metric}`} className="inline-flex items-center gap-1.5 font-mono text-muted">
              <svg width="10" height="10" aria-hidden="true">
                <rect width="10" height="3" y="3.5" rx="1.5" fill={LINE_COLORS[idx % LINE_COLORS.length]} />
              </svg>
              <span>{s.key.name}</span>
            </span>
          ))}
        </div>
      </div>

      {!computed ? (
        <div className="h-[180px] flex items-center justify-center text-xs text-muted bg-surface-subtle rounded-[6px] border border-line">
          当前窗口内暂无可绘制的采样点（等待 Envoy 流量采样）
        </div>
      ) : (
        <svg
          role="img"
          aria-label={title}
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto"
        >
          {/* Horizontal gridlines & Y labels */}
          {computed.yTicks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={tick.y}
                y2={tick.y}
                stroke="#e2e8f0"
                strokeDasharray={idx === 0 ? undefined : "3 3"}
              />
              <text
                x={padLeft - 8}
                y={tick.y + 4}
                textAnchor="end"
                fill="#526174"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
              >
                {tick.value >= 10 ? Math.round(tick.value) : tick.value.toFixed(1)}
                {unit}
              </text>
            </g>
          ))}

          {/* X labels */}
          {computed.xTicks.map((tick, idx) => (
            <text
              key={idx}
              x={tick.x}
              y={height - 8}
              textAnchor={idx === 0 ? "start" : idx === 2 ? "end" : "middle"}
              fill="#526174"
              fontSize="10"
              fontFamily="IBM Plex Mono, monospace"
            >
              {tick.label}
            </text>
          ))}

          {/* Reset markers */}
          {computed.paths.map(
            (p, idx) =>
              p.resetX !== null && (
                <line
                  key={`reset-${idx}`}
                  x1={p.resetX}
                  x2={p.resetX}
                  y1={padTop}
                  y2={padTop + plotH}
                  stroke="#d97706"
                  strokeWidth={1.2}
                  strokeDasharray="4 3"
                />
              ),
          )}

          {/* Lines */}
          {computed.paths.map((p, idx) => (
            <g key={idx}>
              {p.segments.map((d, segIdx) => (
                <path
                  key={segIdx}
                  d={d}
                  fill="none"
                  stroke={p.color}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}

export function StatusDistributionBar({
  status,
}: {
  status: Record<string, number> | undefined;
}) {
  const c2 = status?.["2xx"] ?? 0;
  const c3 = status?.["3xx"] ?? 0;
  const c4 = status?.["4xx"] ?? 0;
  const c5 = status?.["5xx"] ?? 0;
  const total = c2 + c3 + c4 + c5;

  const segments =
    total > 0
      ? [
          { label: "2xx", value: c2, width: (c2 / total) * 100, fill: "#0f9f8c" },
          { label: "3xx", value: c3, width: (c3 / total) * 100, fill: "#2563eb" },
          { label: "4xx", value: c4, width: (c4 / total) * 100, fill: "#d97706" },
          { label: "5xx", value: c5, width: (c5 / total) * 100, fill: "#dc2626" },
        ]
      : [];

  let cursor = 0;

  return (
    <div className="space-y-2.5">
      <svg viewBox="0 0 100 6" preserveAspectRatio="none" className="w-full h-3 rounded-full overflow-hidden bg-surface-subtle">
        {total === 0 ? (
          <rect x="0" y="0" width="100" height="6" fill="#e2e8f0" />
        ) : (
          segments.map((seg) => {
            const x = cursor;
            cursor += seg.width;
            return <rect key={seg.label} x={x} y={0} width={seg.width} height={6} fill={seg.fill} />;
          })
        )}
      </svg>
      <div className="flex items-center justify-between gap-3 flex-wrap text-xs font-mono tabular-nums">
        <span className="text-healthy">2xx: {c2.toFixed(1)}/s</span>
        <span className="text-primary">3xx: {c3.toFixed(1)}/s</span>
        <span className="text-warning">4xx: {c4.toFixed(1)}/s</span>
        <span className="text-danger">5xx: {c5.toFixed(1)}/s</span>
      </div>
    </div>
  );
}
