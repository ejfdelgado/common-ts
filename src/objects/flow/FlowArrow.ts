import { IdGen } from "../IdGen.js";
import type { CompositeConditionDataType } from "../variables/types/DynamicVariables.js";
import type { FlowAnchorSide } from "./FlowBox.js";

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

export abstract class FlowArrow {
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
    if (spec.conditions) {
      this.conditions = spec.conditions;
    }
  }
}

export class FlowArrowBasic extends FlowArrow {}
