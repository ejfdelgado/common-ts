import { sortify } from 'ejfdelgado-common-ts';
import { ConditionType } from 'src/types/DynamicVariables';
import { SelectOptionString } from 'src/types/SelectOptionTypes';

export class ObjComparable {
  static normalize(a: any): any {
    return sortify(a);
  }

  static getCompareOptions(): SelectOptionString[] {
    return [
      { label: 'EQUALS', value: '==' },
    ];
  }
  static compare(aRaw: any, type: ConditionType, bRaw: any): boolean {
    const a = ObjComparable.normalize(aRaw);
    const b = ObjComparable.normalize(bRaw);
    switch (type) {
      case '==':
        return a === b;
      default:
        return false;
    }
  }
}
