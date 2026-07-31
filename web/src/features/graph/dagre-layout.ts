import dagre from "@dagrejs/dagre";
import type {GraphLayoutEngine, GraphLayoutInput, GraphLayoutResult} from "./types";

const defaultSize = {width: 228, height: 112};
const margin = 48;
const rankSeparation = 512;
const nodeSeparation = 256;

export class DagreLayoutEngine implements GraphLayoutEngine {
  layout(input: GraphLayoutInput): GraphLayoutResult {
    const graph = new dagre.graphlib.Graph();
    graph.setDefaultEdgeLabel(() => ({}));
    graph.setGraph({
      rankdir: "LR",
      ranksep: rankSeparation,
      nodesep: nodeSeparation,
      marginx: margin,
      marginy: margin,
      acyclicer: "greedy",
      ranker: "network-simplex",
    });

    for (const node of input.nodes) {
      const size = node.size ?? defaultSize;
      graph.setNode(node.id, size);
    }
    for (const edge of input.edges) {
      if (edge.participatesInLayout && edge.source !== edge.target) {
        graph.setEdge(edge.source, edge.target, {id: edge.id});
      }
    }

    dagre.layout(graph);
    const positions: Record<string, {x: number; y: number}> = {};
    for (const node of input.nodes) {
      const size = node.size ?? defaultSize;
      const laidOut = graph.node(node.id) as {x: number; y: number} | undefined;
      positions[node.id] = laidOut
        ? {x: laidOut.x - size.width / 2, y: laidOut.y - size.height / 2}
        : node.position;
    }
    const laneDimensions = applySemanticLanes(input, positions);
    const dimensions = graph.graph();
    return {
      positions,
      width: Math.max(dimensions.width ?? 0, laneDimensions.width),
      height: Math.max(dimensions.height ?? 0, laneDimensions.height),
    };
  }
}

function applySemanticLanes(input: GraphLayoutInput, positions: Record<string, {x: number; y: number}>): {width: number; height: number} {
  const lanes = new Map<number, GraphLayoutInput["nodes"]>();
  for (const node of input.nodes) {
    if (node.lane === undefined) continue;
    const lane = lanes.get(node.lane) ?? [];
    lane.push(node);
    lanes.set(node.lane, lane);
  }
  if (!lanes.size) return {width: 0, height: 0};

  let x = margin;
  let height = 0;
  for (const [, nodes] of [...lanes].sort(([left], [right]) => left - right)) {
    const ordered = [...nodes].sort((left, right) =>
      (positions[left.id]?.y ?? 0) - (positions[right.id]?.y ?? 0) || left.id.localeCompare(right.id));
    const laneWidth = Math.max(...ordered.map((node) => (node.size ?? defaultSize).width));
    let y = margin;
    for (const node of ordered) {
      const size = node.size ?? defaultSize;
      positions[node.id] = {x, y};
      y += size.height + nodeSeparation;
    }
    height = Math.max(height, y - nodeSeparation + margin);
    x += laneWidth + rankSeparation;
  }
  return {width: x - rankSeparation + margin, height};
}
