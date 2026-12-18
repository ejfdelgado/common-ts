import { IdGen } from "../IdGen.js";
import type { CompositeConditionDataType } from "../variables/types/DynamicVariables.js";
import type { FlowControlId } from "./FlowBox.js";

export interface FlowArrowSpec {
  // provided or system assigned
  id?: string;
  // Conditions
  conditions: CompositeConditionDataType;
  // Origin node
  originNodeId: string;
  originNodeAnchor: FlowControlId;
  // Destination node
  destinationNodeId: string;
  destinationAnchor: FlowControlId;
}

export abstract class FlowArrow {
  id: string;
  originNodeId: string;
  originNodeAnchor: FlowControlId;
  destinationNodeId: string;
  destinationAnchor: FlowControlId;
  conditions: CompositeConditionDataType = {
    kind: "GROUP",
    negated: false,
    list: [],
  };

  constructor(spec: FlowArrowSpec) {
    this.id = spec.id ?? IdGen.uuid();
    this.originNodeId = spec.originNodeId;
    this.originNodeAnchor = spec.originNodeAnchor;
    this.destinationNodeId = spec.destinationNodeId;
    this.destinationAnchor = spec.destinationAnchor;
    if (spec.conditions) {
      this.conditions = spec.conditions;
    }
  }
}

export class FlowArrowBasic extends FlowArrow {}
