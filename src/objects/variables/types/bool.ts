import type { ConditionType } from './DynamicVariables.js';
import type { SelectOptionString } from './SelectOptionTypes.js';


export class BoolComparable {
  static normalize(a: any): any {
    if (typeof a == 'string') {
      // "false", "0" and "" are false, otherwise any non empty text would be true
      const text = a.trim().toLowerCase();
      return !(text === '' || text === 'false' || text === '0');
    }
    return !!a;
  }

  static getCompareOptions(): SelectOptionString[] {
    return [
      { label: 'EQUALS', value: '==' },
    ];
  }
  static compare(aRaw: any, type: ConditionType, bRaw: any): boolean {
    const a = BoolComparable.normalize(aRaw);
    const b = BoolComparable.normalize(bRaw);
    switch (type) {
      case '==':
        return a === b;
      default:
        return false;
    }
  }
}
