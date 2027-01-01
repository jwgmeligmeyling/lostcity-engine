import CategoryType from '#/cache/config/CategoryType.js';
import LocType from '#/cache/config/LocType.js';
import { LocAngle, LocShape } from '#/engine/routefinder/index.js';
import ScriptProvider from '#/engine/script/ScriptProvider.js';
import ServerTriggerType from '#/engine/script/ServerTriggerType.js';
import World from '#/engine/World.js';
import Environment from '#/util/Environment.js';

/** West, north, east, south: the same order as the angle of a straight wall. */
export const DIRS: readonly (readonly [number, number])[] = [
    [-1, 0],
    [0, 1],
    [1, 0],
    [0, -1]
];

/** Doors and gates that swing open for everybody. */
const FREE_CATEGORIES = [
    'door_closed',
    'reverse_door_closed',
    'door_left_closed',
    'door_right_closed',
    'reverse_door_left_closed',
    'reverse_door_right_closed',
    'gate_main_closed',
    'gate_outer_closed',
    'door_open_and_close',
    'double_door_open_and_close_left',
    'double_door_open_and_close_right'
];

/** Doors with a script of their own that still let everybody through, on a members world. */
const FREE_DOORS = ['membergatel', 'membergater', 'memberfencegate_l', 'memberfencegate_r', 'loc_3197', 'loc_3198', 'guidorgatelclosed', 'guidorgaterclosed', 'death_fencegate_l', 'death_fencegate_r', 'chronodoorl', 'chronodoorr', 'jewellersdoor'];

export interface Door {
    x: number;
    z: number;
    level: number;
    type: number;
}

/**
 * All the doors and gates in the world, by the side of the tile they are on. A door is only listed when anyone can open
 * it: the ones that need a key, a quest or a skill level have their own script and are treated as a wall, unless they
 * are listed as a link.
 */
class DoorMap {
    private readonly doors: Map<number, Door> = new Map();
    size: number = 0;

    private static key(x: number, z: number, level: number, dir: number): number {
        return (x + z * 16384) * 16 + level * 4 + dir;
    }

    init(): void {
        const categories = new Set(FREE_CATEGORIES.map(name => CategoryType.getId(name)).filter(id => id !== -1));

        for (let id = 0; id < LocType.count; id++) {
            const type = LocType.get(id);
            if (categories.has(type.category) && !ScriptProvider.getByTriggerSpecific(ServerTriggerType.OPLOC1, type.id, -1)) {
                this.openable.add(id);
            }
        }
        for (const name of Environment.node.members ? FREE_DOORS : []) {
            const id = LocType.getId(name);
            if (id !== -1) {
                this.openable.add(id);
            }
        }

        for (const zone of World.gameMap.getAllZones()) {
            for (const loc of zone.getAllLocsSafe()) {
                if (loc.shape === LocShape.WALL_STRAIGHT && this.openable.has(loc.type)) {
                    this.add({ x: loc.x, z: loc.z, level: loc.level, type: loc.type }, loc.angle as LocAngle);
                } else if (loc.shape === LocShape.WALL_DIAGONAL && this.openable.has(loc.type)) {
                    // stands in the middle of a tile instead of between two, so it is treated as a link
                    this.diagonal.push({ x: loc.x, z: loc.z, level: loc.level, type: loc.type });
                }
            }
        }
    }

    private readonly openable: Set<number> = new Set();
    readonly diagonal: Door[] = [];

    private add(door: Door, angle: LocAngle): void {
        const [dx, dz] = DIRS[angle];
        this.doors.set(DoorMap.key(door.x, door.z, door.level, angle), door);
        this.doors.set(DoorMap.key(door.x + dx, door.z + dz, door.level, (angle + 2) % 4), door);
        this.size++;
    }

    /** The door between a tile and the next one in a direction (index into {@link DIRS}), if there is one. */
    at(x: number, z: number, level: number, dir: number): Door | undefined {
        return this.doors.get(DoorMap.key(x, z, level, dir));
    }

    /** This door will not open for us after all. */
    remove(door: Door): void {
        for (const [key, other] of this.doors) {
            if (other === door) {
                this.doors.delete(key);
            }
        }
    }
}

export default new DoorMap();
