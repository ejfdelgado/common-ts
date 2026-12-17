import type { ConditionType } from './DynamicVariables.js';
import type { SelectOptionString } from './SelectOptionTypes.js';

export interface ComparableData {
  normalize(a: any): any;
  getCompareOptions(): SelectOptionString[];
  compare(a: any, type: ConditionType, b: any): boolean;
}
