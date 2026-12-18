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

export abstract class FlowBox {
  // Upper Left Corner
  x: number = 0;
  y: number = 0;
  // Dimensions
  width: number = 400;
  height: number = 200;
  // corners
  corners: Point2D[] = [];
  anchors: Point2D[] = [];
  controls: Point2D[] = [];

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

  static computeAnchors(el: FlowBox): Point2D[] {
    const halfWidth = el.width / 2;
    const halfHeight = el.height / 2;
    const center: Point2D = {
      x: el.x + halfWidth,
      y: el.y + halfHeight,
    };
    return [
      { x: center.x - halfWidth, y: center.y },
      { x: center.x, y: center.y - halfHeight },
      { x: center.x + halfWidth, y: center.y },
      { x: center.x, y: center.y + halfHeight },
    ];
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
