import { IdGen } from "../IdGen.js";
import type { CompositeConditionDataType } from "../variables/types/DynamicVariables.js";

export interface FlowArrowSpec {
  // system assigned
  id?: string;
  // Conditions
  conditions: CompositeConditionDataType;
}

export abstract class FlowArrow {
  id: string;
  conditions: CompositeConditionDataType = {
    kind: "GROUP",
    negated: false,
    list: [],
  };

  constructor(spec: FlowArrowSpec) {
    this.id = spec.id ?? IdGen.uuid();
    if (spec.conditions) {
      this.conditions = spec.conditions;
    }
  }
}

export class FlowArrowBasic extends FlowArrow {}
