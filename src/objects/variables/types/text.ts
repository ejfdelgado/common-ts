import { ConditionType } from 'src/types/DynamicVariables';
import { SelectOptionString } from 'src/types/SelectOptionTypes';

export class TextComparable {
  static normalize(a: any): any {
    return `${a}`.toLocaleLowerCase();
  }

  static getCompareOptions(): SelectOptionString[] {
    return [
      { label: 'EQUALS', value: '==' },
      { label: 'STARTS_WITH', value: 'STARTS_WITH' },
      { label: 'ENDS_WITH', value: 'ENDS_WITH' },
      { label: 'CONTAINS', value: 'CONTAINS' },
    ];
  }
  static compare(aRaw: any, type: ConditionType, bRaw: any): boolean {
    const a = TextComparable.normalize(aRaw);
    const b = TextComparable.normalize(bRaw);
    switch (type) {
      case '==':
        return a === b;
      case 'STARTS_WITH':
        return a.startsWith(b);
      case 'ENDS_WITH':
        return a.endsWith(b);
      case 'CONTAINS':
        return a.includes(b);
      default:
        return false;
    }
  }
}
