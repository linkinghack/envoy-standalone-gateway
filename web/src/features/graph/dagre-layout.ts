import dagre from "@dagrejs/dagre";
import type {GraphLayoutEngine, GraphLayoutInput, GraphLayoutResult} from "./types";

const defaultSize = {width: 228, height: 104};

export class DagreLayoutEngine implements GraphLayoutEngine {
  layout(input: GraphLayoutInput): GraphLayoutResult {
    const graph = new dagre.graphlib.Graph();
    graph.setDefaultEdgeLabel(() => ({}));
    graph.setGraph({
      rankdir: "LR",
      ranksep: 104,
      nodesep: 48,
      marginx: 32,
      marginy: 32,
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
    const dimensions = graph.graph();
    return {
      positions,
      width: dimensions.width ?? 0,
      height: dimensions.height ?? 0,
    };
  }
}
