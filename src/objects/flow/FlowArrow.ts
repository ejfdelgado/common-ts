import { IdGen } from "../IdGen.js";

export abstract class FlowArrow {
    id: string;

    constructor(id?: string) {
        this.id = id ?? IdGen.uuid();
    }
}

export class FlowArrowBasic extends FlowArrow {

}