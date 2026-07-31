export type GraphPosition = {x: number; y: number};

export type GraphNodeSize = {width: number; height: number};

export type GraphLayoutNode = {
  id: string;
  position: GraphPosition;
  size?: GraphNodeSize;
  lane?: number;
};

export type GraphLayoutEdge = {
  id: string;
  source: string;
  target: string;
  participatesInLayout: boolean;
};

export type GraphLayoutInput = {
  nodes: GraphLayoutNode[];
  edges: GraphLayoutEdge[];
};

export type GraphLayoutResult = {
  positions: Record<string, GraphPosition>;
  width: number;
  height: number;
};

export interface GraphLayoutEngine {
  layout(input: GraphLayoutInput): GraphLayoutResult;
}
