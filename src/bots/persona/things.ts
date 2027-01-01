import ObjType from '#/cache/config/ObjType.js';
import Environment from '#/util/Environment.js';

/** Names that did not mean anything. Not every metal comes in every shape, so that is not always a mistake. */
export const unheardOf: Set<string> = new Set();

/** An item by its debug name, or null when this world does not have it. */
export function itemType(name: string): ObjType | null {
    const id = ObjType.getId(name);
    if (id === -1) {
        unheardOf.add(name);
        return null;
    }
    const type = ObjType.get(id);
    return type.members && !Environment.node.members ? null : type;
}
