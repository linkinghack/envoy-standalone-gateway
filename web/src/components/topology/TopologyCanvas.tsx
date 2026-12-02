import React, { useMemo, useRef, useState } from "react";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import type { TopologyEdge, TopologyNode } from "@/api/types";
import { Button } from "@/components/ui/primitives";

interface PositionedNode {
  node: TopologyNode;
  x: number;
  y: number;
  width: number;
  height: number;
  column: number;
}

const NODE_WIDTH = 224;
const NODE_HEIGHT = 76;
const COL_GAP = 104;
const ROW_GAP = 22;
const PADDING = 36;

function nodeColumn(kind: TopologyNode["kind"]): number {
  switch (kind) {
    case "listener":
      return 0;
    case "virtual_host":
    case "route":
      return 1;
    case "cluster":
    case "terminal":
      return 2;
    case "endpoint":
      return 3;
    default:
      return 2;
  }
}

function nodeAccentHex(node: TopologyNode): string {
  const health = (node.health ?? "").toUpperCase();
  if (health.includes("UNHEALTHY") || health.includes("FAIL")) return "#dc2626";
  if (health.includes("DEGRADED") || health.includes("DRAIN")) return "#d97706";
  if (node.kind === "listener") return "#2563eb";
  if (node.kind === "cluster" || node.kind === "endpoint") return "#0f9f8c";
  if (node.kind === "terminal") return "#d97706";
  return "#475569";
}

function truncateText(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

export function TopologyCanvas({
  nodes,
  edges,
  selectedId,
  highlightedIds,
  onSelectNode,
  onSelectEdge,
}: {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  selectedId: string | null;
  highlightedIds: Set<string> | null;
  onSelectNode: (node: TopologyNode) => void;
  onSelectEdge: (edge: TopologyEdge) => void;
}) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const layout = useMemo(() => {
    const columns = new Map<number, TopologyNode[]>();
    for (const node of nodes) {
      const col = nodeColumn(node.kind);
      const list = columns.get(col) ?? [];
      list.push(node);
      columns.set(col, list);
    }

    const usedColumns = [...columns.keys()].sort((a, b) => a - b);
    const colIndexMap = new Map<number, number>();
    usedColumns.forEach((c, idx) => colIndexMap.set(c, idx));

    const maxRows = Math.max(1, ...usedColumns.map((c) => columns.get(c)?.length ?? 0));
    const totalHeight = Math.max(420, PADDING * 2 + maxRows * NODE_HEIGHT + (maxRows - 1) * ROW_GAP);
    const totalWidth = Math.max(
      820,
      PADDING * 2 + usedColumns.length * NODE_WIDTH + Math.max(0, usedColumns.length - 1) * COL_GAP,
    );

    const positioned = new Map<string, PositionedNode>();
    for (const col of usedColumns) {
      const colItems = columns.get(col) ?? [];
      const visualCol = colIndexMap.get(col) ?? 0;
      const colTotalH = colItems.length * NODE_HEIGHT + Math.max(0, colItems.length - 1) * ROW_GAP;
      const startY = Math.max(PADDING, (totalHeight - colTotalH) / 2);
      const x = PADDING + visualCol * (NODE_WIDTH + COL_GAP);

      colItems.forEach((node, rowIdx) => {
        const y = startY + rowIdx * (NODE_HEIGHT + ROW_GAP);
        positioned.set(node.id, {
          node,
          x,
          y,
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
          column: visualCol,
        });
      });
    }

    return { positioned, totalWidth, totalHeight, usedColumns };
  }, [nodes]);

  const handleMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if ((e.target as HTMLElement).closest("[data-topology-interactive]")) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!dragRef.current) return;
    setOffset({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };

  const handleMouseUp = () => {
    dragRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    setScale((prev) => Math.min(2, Math.max(0.45, Number((prev * factor).toFixed(2)))));
  };

  const resetView = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const columnTitles: Record<number, string> = {
    0: "入口 Listener",
    1: "域名与路由 Route",
    2: "后端 Cluster / 动作",
    3: "端点 Endpoint",
  };

  return (
    <div className="relative border border-line rounded-[8px] bg-surface overflow-hidden">
      {/* Toolbar */}
      <div className="px-4 py-2.5 border-b border-line bg-surface-subtle flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-primary" /> Listener
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-slate-600" /> Route / VHost
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-healthy" /> Cluster / Endpoint
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-warning" /> Terminal
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            aria-label="缩小画布"
            onClick={() => setScale((s) => Math.max(0.45, Number((s - 0.15).toFixed(2))))}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </Button>
          <span className="text-xs font-mono text-muted w-12 text-center tabular-nums">
            {Math.round(scale * 100)}%
          </span>
          <Button
            size="sm"
            variant="ghost"
            aria-label="放大画布"
            onClick={() => setScale((s) => Math.min(2, Number((s + 0.15).toFixed(2))))}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="secondary" onClick={resetView}>
            <Maximize2 className="h-3.5 w-3.5" />
            <span>重置视图</span>
          </Button>
        </div>
      </div>

      <svg
        role="img"
        aria-label="Envoy 实时生效流量拓扑图"
        viewBox={`0 0 ${layout.totalWidth} ${layout.totalHeight}`}
        className="w-full h-[520px] bg-canvas/60 cursor-grab active:cursor-grabbing select-none"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
      >
        <defs>
          <pattern id="topo-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="1" fill="#cbd5e1" opacity="0.55" />
          </pattern>
          <marker
            id="topo-arrow"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#94a3b8" />
          </marker>
          <marker
            id="topo-arrow-active"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#2563eb" />
          </marker>
        </defs>

        <rect width="100%" height="100%" fill="url(#topo-grid)" />

        <g transform={`translate(${offset.x}, ${offset.y}) scale(${scale})`}>
          {/* Column headers */}
          {layout.usedColumns.map((col, idx) => (
            <text
              key={col}
              x={PADDING + idx * (NODE_WIDTH + COL_GAP)}
              y={20}
              fill="#526174"
              fontSize="11"
              fontWeight="600"
              fontFamily="IBM Plex Mono, monospace"
            >
              {columnTitles[col] ?? "RESOURCE"}
            </text>
          ))}

          {/* Edges */}
          {edges.map((edge) => {
            const src = layout.positioned.get(edge.source);
            const dst = layout.positioned.get(edge.target);
            if (!src || !dst) return null;

            const x1 = src.x + src.width;
            const y1 = src.y + src.height / 2;
            const x2 = dst.x;
            const y2 = dst.y + dst.height / 2;
            const dx = Math.max(40, (x2 - x1) * 0.45);
            const pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

            const isSelected = selectedId === edge.id || selectedId === edge.source || selectedId === edge.target;
            const isDimmed =
              highlightedIds !== null && !highlightedIds.has(edge.source) && !highlightedIds.has(edge.target);

            const labelText = edge.match?.summary
              ? truncateText(edge.match.summary, 22)
              : edge.weight
                ? `w=${edge.weight}`
                : "";

            return (
              <g
                key={edge.id}
                data-topology-interactive="edge"
                opacity={isDimmed ? 0.22 : 1}
                className="cursor-pointer"
                onClick={() => onSelectEdge(edge)}
              >
                <path d={pathD} fill="none" stroke="transparent" strokeWidth={12} />
                <path
                  d={pathD}
                  fill="none"
                  stroke={isSelected ? "#2563eb" : "#94a3b8"}
                  strokeWidth={isSelected ? 2.4 : 1.5}
                  strokeDasharray={edge.kind === "redirect" || edge.kind === "direct_response" ? "5 4" : undefined}
                  markerEnd={isSelected ? "url(#topo-arrow-active)" : "url(#topo-arrow)"}
                />
                {labelText && (
                  <g transform={`translate(${(x1 + x2) / 2}, ${(y1 + y2) / 2 - 10})`}>
                    <rect
                      x={-54}
                      y={-10}
                      width={108}
                      height={18}
                      rx={4}
                      fill="#ffffff"
                      stroke={isSelected ? "#2563eb" : "#d7dee9"}
                      strokeWidth={1}
                    />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      fill="#0b1220"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      {labelText}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Nodes */}
          {[...layout.positioned.values()].map(({ node, x, y, width, height }) => {
            const isSelected = selectedId === node.id;
            const isDimmed = highlightedIds !== null && !highlightedIds.has(node.id);
            const accent = nodeAccentHex(node);
            const epCount = node.endpoints?.length ?? 0;
            const healthyEpCount =
              node.endpoints?.filter((ep) => ep.health.toUpperCase() === "HEALTHY").length ?? 0;

            return (
              <g
                key={node.id}
                data-topology-interactive="node"
                transform={`translate(${x}, ${y})`}
                opacity={isDimmed ? 0.25 : 1}
                className="cursor-pointer"
                onClick={() => onSelectNode(node)}
              >
                <rect
                  width={width}
                  height={height}
                  rx={8}
                  fill="#ffffff"
                  stroke={isSelected ? "#2563eb" : "#d7dee9"}
                  strokeWidth={isSelected ? 2.5 : 1.2}
                />
                <rect x={0} y={0} width={5} height={height} rx={2} fill={accent} />

                <text
                  x={14}
                  y={21}
                  fill="#526174"
                  fontSize="10"
                  fontWeight="600"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {`${node.kind.toUpperCase()}${node.protocol ? ` · ${node.protocol}` : ""}`}
                </text>

                <text
                  x={14}
                  y={42}
                  fill="#0b1220"
                  fontSize="13"
                  fontWeight="600"
                  fontFamily="IBM Plex Sans Variable, sans-serif"
                >
                  {truncateText(node.name, 24)}
                </text>

                <text
                  x={14}
                  y={61}
                  fill="#526174"
                  fontSize="11"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {epCount > 0
                    ? `端点 ${healthyEpCount}/${epCount} 健康`
                    : truncateText(node.summary || node.owner?.name || node.health || "active", 28)}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
