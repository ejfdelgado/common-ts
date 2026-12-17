import type { ConditionType } from './DynamicVariables.js';
import type { SelectOptionString } from './SelectOptionTypes.js';

export class NumericComparable {
  static normalize(a: any): any {
    if (typeof a == 'number') {
      return a;
    } else if (typeof a == 'string') {
      return parseFloat(a);
    } else {
      return 0;
    }
  }

  static getCompareOptions(): SelectOptionString[] {
    return [
      { label: 'EQUALS', value: '==' },
      { label: '>', value: '>' },
      { label: '>=', value: '>=' },
      { label: '<', value: '<' },
      { label: '<=', value: '<=' },
    ];
  }

  static compare(aRaw: any, type: ConditionType, bRaw: any): boolean {
    const a = NumericComparable.normalize(aRaw);
    const b = NumericComparable.normalize(bRaw);
    switch (type) {
      case '==':
        return a === b;
      case '>':
        return a > b;
      case '>=':
        return a >= b;
      case '<':
        return a < b;
      case '<=':
        return a <= b;
      default:
        return false;
    }
  }
}
