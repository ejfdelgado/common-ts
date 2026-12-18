import { IdGen } from "../IdGen.js";
import type { CompositeConditionDataType } from "../variables/types/DynamicVariables.js";

export interface FlowArrowSpec {
  // provided or system assigned
  id?: string;
  // Conditions
  conditions: CompositeConditionDataType;
  // Origin node
  originNodeId: string;
  // Destination node
  destinationNodeId: string;
}

export abstract class FlowArrow {
  id: string;
  originNodeId: string;
  destinationNodeId: string;
  conditions: CompositeConditionDataType = {
    kind: "GROUP",
    negated: false,
    list: [],
  };

  constructor(spec: FlowArrowSpec) {
    this.id = spec.id ?? IdGen.uuid();
    this.originNodeId = spec.originNodeId;
    this.destinationNodeId = spec.destinationNodeId;
    if (spec.conditions) {
      this.conditions = spec.conditions;
    }
  }
}

export class FlowArrowBasic extends FlowArrow {}
