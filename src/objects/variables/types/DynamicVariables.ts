import type { SelectOptionString } from "./SelectOptionTypes.js";

export const VARIABLE_TYPE: SelectOptionString[] = [
  { label: "Constant", value: "CONS" },
  { label: "Variable", value: "VAR" },
];

export type DynamicVariableType = "VAR" | "CONS";

export interface DynamicVariableRef {
  type: DynamicVariableType;
  constant: any;
  variable: string;
}

export const NEGATION_TYPE: SelectOptionString[] = [
  { label: "", value: "" },
  { label: "NOT", value: "!" },
];

export const CONDITION_TYPE: SelectOptionString[] = [
  { label: "==", value: "==" },
  { label: ">", value: ">" },
  { label: ">=", value: ">=" },
  { label: "<", value: "<" },
  { label: "<=", value: "<=" },
  { label: "STARTS_WITH", value: "STARTS_WITH" },
  { label: "ENDS_WITH", value: "ENDS_WITH" },
  { label: "CONTAINS", value: "CONTAINS" },
];

export type ConditionType =
  | "=="
  | ">"
  | ">="
  | "<"
  | "<="
  | "CONTAINS"
  | "STARTS_WITH"
  | "ENDS_WITH";

export interface ConditionDataType {
  // When true the result of "a <type> b" is negated
  negated?: boolean;
  a: DynamicVariableRef;
  type: ConditionType;
  b: DynamicVariableRef;
}

export const GROUP_OPERATOR_TYPE: SelectOptionString[] = [
  { label: "AND", value: "AND" },
  { label: "OR", value: "OR" },
];

export type GroupOperatorType = "AND" | "OR";

// A single "a <type> b" comparison inside a composite condition
export interface LeafConditionDataType extends ConditionDataType {
  kind: "LEAF";
}

// The items of list joined by operator; items can be leaves or other groups.
// An empty AND group is true and an empty OR group is false.
export interface GroupConditionDataType {
  kind: "GROUP";
  operator: GroupOperatorType;
  // When true the result of the whole group is negated
  negated?: boolean;
  list: CompositeConditionDataType[];
}

// Tree of conditions, e.g. (a OR b) AND NOT (c AND d)
export type CompositeConditionDataType =
  | LeafConditionDataType
  | GroupConditionDataType;
