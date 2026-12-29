import type { FunctionType } from "../functions/FunctionType.js";
import type { SelectOptionString } from "./SelectOptionTypes.js";

export const VARIABLE_TYPE: SelectOptionString[] = [
  { label: "Constant", value: "CONS" },
  { label: "Variable", value: "VAR" },
  { label: "Function", value: "FUN" },
];

export type DynamicVariableType = "VAR" | "CONS" | "FUN";

export interface DynamicVariableRef {
  type: DynamicVariableType;
  constant: any;
  variable: string;
  // FUN only: the function to run. The value is its first output (see
  // FunctionExecutor.evaluate). Its inputs can be functions too.
  func?: FunctionType;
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

// Fields shared by every item of a composite condition
export interface CompositeConditionItem {
  // Joins this item with the previous item of its group.
  // Ignored on the first item of a group and on the root; missing means AND.
  operator?: GroupOperatorType;
}

// A single "a <type> b" comparison inside a composite condition
export interface LeafConditionDataType extends ConditionDataType, CompositeConditionItem {
  kind: "LEAF";
}

// The items of list joined by their operators, AND before OR:
// "a AND b OR c AND d" is "(a AND b) OR (c AND d)".
// Items can be leaves or other groups. An empty group is true.
export interface GroupConditionDataType extends CompositeConditionItem {
  kind: "GROUP";
  // When true the result of the whole group is negated
  negated?: boolean;
  list: CompositeConditionDataType[];
}

// Tree of conditions, e.g. (a OR b) AND NOT (c AND d)
export type CompositeConditionDataType =
  | LeafConditionDataType
  | GroupConditionDataType;
