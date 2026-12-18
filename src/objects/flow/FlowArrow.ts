import { IdGen } from "../IdGen.js";
import type { CompositeConditionDataType } from "../variables/types/DynamicVariables.js";
import type { FlowAnchorSide } from "./FlowBox.js";
import type { FlowSerializable } from "./FlowSerializable.js";

export interface FlowArrowSpec {
  // provided or system assigned
  id?: string;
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
      conditions: structuredClone(this.conditions),
      originNodeId: this.originNodeId,
      originAnchor: this.originAnchor,
      destinationNodeId: this.destinationNodeId,
      destinationAnchor: this.destinationAnchor,
    };
  }
}

export class FlowArrowBasic extends FlowArrow {}
