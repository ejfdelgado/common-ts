import { IdGen } from "../IdGen.js";
import type { CompositeConditionDataType } from "../variables/types/DynamicVariables.js";
import type { FlowAnchorSide } from "./FlowBox.js";
import type { FlowSerializable } from "./FlowSerializable.js";

// When the run can follow an arrow, if its conditions are true:
// - onSuccess: once its origin ran all its functions
// - onError: once its origin died, after FlowCanvasExecution.MAX_TRIES failed
//   tries, e.g. to go to a fallback node
export type FlowArrowKind = "onSuccess" | "onError";

export const FLOW_ARROW_KINDS: FlowArrowKind[] = ["onSuccess", "onError"];

export interface FlowArrowSpec {
  // provided or system assigned
  id?: string;
  // Defaults to onSuccess
  kind?: FlowArrowKind;
  // Conditions; defaults to an empty, non-negated GROUP
  conditions?: CompositeConditionDataType;
  // Origin node
  originNodeId: string;
  originAnchor: FlowAnchorSide;
  // Destination node
  destinationNodeId: string;
  destinationAnchor: FlowAnchorSide;
}

export abstract class FlowArrow implements FlowSerializable, FlowArrowSpec {
  id: string;
  kind: FlowArrowKind = "onSuccess";
  originNodeId: string;
  originAnchor: FlowAnchorSide;
  destinationNodeId: string;
  destinationAnchor: FlowAnchorSide;
  conditions: CompositeConditionDataType = {
    kind: "GROUP",
    negated: false,
    list: [],
  };

  constructor(spec: FlowArrowSpec) {
    this.id = spec.id ?? IdGen.uuid();
    if (spec.kind !== undefined) {
      this.kind = spec.kind;
    }
    this.originNodeId = spec.originNodeId;
    this.originAnchor = spec.originAnchor;
    this.destinationNodeId = spec.destinationNodeId;
    this.destinationAnchor = spec.destinationAnchor;
    // Copies on the way in and out, so the arrow never shares its
    // conditions with a spec or a saved snapshot
    if (spec.conditions) {
      this.conditions = structuredClone(spec.conditions);
    }
  }

  getJson(): FlowArrowSpec {
    return {
      id: this.id,
      kind: this.kind,
      conditions: structuredClone(this.conditions),
      originNodeId: this.originNodeId,
      originAnchor: this.originAnchor,
      destinationNodeId: this.destinationNodeId,
      destinationAnchor: this.destinationAnchor,
    };
  }
}

export class FlowArrowBasic extends FlowArrow {}
