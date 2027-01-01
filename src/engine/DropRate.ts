import ObjType from '#/cache/config/ObjType.js';
import Npc from '#/engine/entity/Npc.js';
import { Inventory } from '#/engine/Inventory.js';
import ScriptState from '#/engine/script/ScriptState.js';
import ServerTriggerType from '#/engine/script/ServerTriggerType.js';
import Environment from '#/util/Environment.js';
import { MAX_DROP_RATE } from '#/util/WorldConfig.js';

/**
 * The drop rate multiplier of this world (`node.dropRate`), 1 or more.
 *
 * Stack sizes are scaled in `OBJ_ADD`, see below. The odds of unique drops are scaled by the drop tables in content,
 * which get this from `map_drop_rate`.
 */
export function getDropRate(): number {
    return Math.min(Math.max(Math.trunc(Environment.node.dropRate), 1), MAX_DROP_RATE);
}

/**
 * How many of `objType` a script really puts on the ground when it asks for `count`.
 *
 * Only loot is scaled: a stackable obj (coins, runes, ammo, notes) added by an npc's own queue, which is where death
 * scripts run. Ammo that misses, player deaths and other ground items come from other triggers.
 */
export function scaleDropCount(state: ScriptState, objType: ObjType, count: number): number {
    if (!objType.stackable || !(state.self instanceof Npc) || state.trigger < ServerTriggerType.AI_QUEUE1 || state.trigger > ServerTriggerType.AI_QUEUE20) {
        return count;
    }

    return Math.min(count * getDropRate(), Inventory.STACK_LIMIT);
}
