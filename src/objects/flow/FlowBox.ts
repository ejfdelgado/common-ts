export interface Point2D {
  x: number;
  y: number;
}

export function printPoint2D(p: Point2D) {
  return `X: ${p.x.toFixed(2)} Y: ${p.y.toFixed(2)}`;
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export function printPoint3D(p: Point3D) {
  return `X: ${p.x.toFixed(2)} Y: ${p.y.toFixed(2)} Z: ${p.z.toFixed(2)}`;
}

// Side of the box where an anchor lives. Arrows attach to a (box, side) pair.
export type FlowAnchorSide = "left" | "top" | "right" | "bottom";

export const FLOW_ANCHOR_SIDES: FlowAnchorSide[] = [
  "left",
  "top",
  "right",
  "bottom",
];

export interface FlowAnchor extends Point2D {
  side: FlowAnchorSide;
  // Unit vector pointing out of the box; arrows leave/enter along it
  normal: Point2D;
}

const ANCHOR_NORMALS: Record<FlowAnchorSide, Point2D> = {
  left: { x: -1, y: 0 },
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
};

export abstract class FlowBox {
  // Upper Left Corner
  x: number = 0;
  y: number = 0;
  // Dimensions
  width: number = 400;
  height: number = 200;
  // corners
  corners: Point2D[] = [];
  // Ordered as FLOW_ANCHOR_SIDES: left, top, right, bottom
  anchors: FlowAnchor[] = [];
  controls: Point2D[] = [];

  constructor() {
    this.recomputeAll();
  }

  getAnchor(side: FlowAnchorSide): FlowAnchor {
    return this.anchors[FLOW_ANCHOR_SIDES.indexOf(side)]!;
  }

  // Anchor nearest to an arbitrary point (e.g. the mouse while drawing an arrow)
  closestAnchor(point: Point2D): FlowAnchor {
    let best = this.anchors[0]!;
    let bestDist = Infinity;
    for (const anchor of this.anchors) {
      const d = (anchor.x - point.x) ** 2 + (anchor.y - point.y) ** 2;
      if (d < bestDist) {
        bestDist = d;
        best = anchor;
      }
    }
    return best;
  }

  // Pick the pair of anchors (one per box) that gives the shortest arrow
  static closestAnchorPair(
    from: FlowBox,
    to: FlowBox,
  ): { from: FlowAnchor; to: FlowAnchor } {
    let best = { from: from.anchors[0]!, to: to.anchors[0]! };
    let bestDist = Infinity;
    for (const a of from.anchors) {
      for (const b of to.anchors) {
        const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
        if (d < bestDist) {
          bestDist = d;
          best = { from: a, to: b };
        }
      }
    }
    return best;
  }

  recomputeCorners() {
    this.corners = FlowBox.computeCorners(this);
  }

  recomputeAnchors() {
    this.anchors = FlowBox.computeAnchors(this);
  }

  recomputeAll() {
    this.recomputeAnchors();
    this.recomputeCorners();
    this.controls = [...this.corners, ...this.anchors];
  }

  static computeCorners(el: FlowBox): Point2D[] {
    return [
      { x: el.x, y: el.y },
      { x: el.x + el.width, y: el.y },
      { x: el.x + el.width, y: el.y + el.height },
      { x: el.x, y: el.y + el.height },
    ];
  }

  static computeAnchors(el: FlowBox): FlowAnchor[] {
    const halfWidth = el.width / 2;
    const halfHeight = el.height / 2;
    const center: Point2D = {
      x: el.x + halfWidth,
      y: el.y + halfHeight,
    };
    return FLOW_ANCHOR_SIDES.map((side) => {
      const normal = ANCHOR_NORMALS[side];
      return {
        side,
        normal,
        x: center.x + normal.x * halfWidth,
        y: center.y + normal.y * halfHeight,
      };
    });
  }

  // For resizing purposes
  setSize(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.recomputeAll();
  }

  // For dragging purposes
  setXY(point: Point2D) {
    this.x = point.x;
    this.y = point.y;
    this.recomputeAll();
  }

  getXY(): Point2D {
    return {
      x: this.x,
      y: this.y,
    };
  }
}
