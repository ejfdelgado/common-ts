import { sortify } from 'ejfdelgado-common-ts';
import { ConditionType } from 'src/types/DynamicVariables';
import { SelectOptionString } from 'src/types/SelectOptionTypes';

export class ListComparable {
  static normalize(a: any): any {
    if (a instanceof Array) {
      return a;
    } else {
      return [a];
    }
  }

  static getCompareOptions(): SelectOptionString[] {
    return [
      { label: 'EQUALS', value: '==' },
      { label: 'CONTAINS', value: 'CONTAINS' },
    ];
  }

  /**
   * It sais if a contains b
   * @param a
   * @param b
   * @returns
   */
  static contains(a: any[], b: any[]): boolean {
    // Elements are compared by value (sortify) so objects and arrays inside the lists match
    const aKeys = new Set(a.map((el: any) => sortify(el)));
    return b.every((el: any) => aKeys.has(sortify(el)));
  }

  static compare(aRaw: any, type: ConditionType, bRaw: any): boolean {
    const a = ListComparable.normalize(aRaw);
    const b = ListComparable.normalize(bRaw);
    switch (type) {
      case '==':
        return ListComparable.contains(a, b) && ListComparable.contains(b, a);
      case 'CONTAINS':
        return ListComparable.contains(a, b);
      default:
        return false;
    }
  }
}
