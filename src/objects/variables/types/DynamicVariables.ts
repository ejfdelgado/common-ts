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

export type ExtendedConditionType = "AND" | "OR";

export interface ExtendedConditionDataType {
  type: ExtendedConditionType;
  condition: ConditionDataType;
}

export interface CompositeConditionDataType extends ExtendedConditionDataType {
  list: CompositeConditionDataType[];
}
