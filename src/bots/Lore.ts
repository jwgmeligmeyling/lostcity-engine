import { seqId } from '#/bots/ids.js';
import DbRowType from '#/cache/config/DbRowType.js';
import DbTableType from '#/cache/config/DbTableType.js';
import ObjType from '#/cache/config/ObjType.js';
import SpotanimType from '#/cache/config/SpotanimType.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** Columns of `consume_table`. */
const CONSUME_OBJ = 0;
const CONSUME_HEAL = 3;

/** Hitpoints restored by everything edible, by obj id. */
export const foods: Map<number, number> = new Map();

/** Emote buttons on the controls tab. */
export const EMOTES: Record<string, string> = {
    cry: 'controls:com_13',
    think: 'controls:com_14',
    wave: 'controls:com_15',
    bow: 'controls:com_16',
    angry: 'controls:com_17',
    dance: 'controls:com_18',
    beckon: 'controls:com_19',
    yes: 'controls:com_20',
    no: 'controls:com_21',
    laugh: 'controls:com_22',
    cheer: 'controls:com_23',
    clap: 'controls:com_24',
    kiss: 'controls:com_45'
};

/** General knowledge about the game, looked up once from the running content. */
class Lore {
    readonly emoteByAnim: Map<number, string> = new Map();
    readonly levelUpSpotanims: Set<number> = new Set();

    init(): void {
        this.emoteByAnim.clear();
        for (const name of Object.keys(EMOTES)) {
            const anim = seqId(name === 'kiss' ? 'emote_blow_kiss' : `emote_${name}`);
            if (anim !== -1) {
                this.emoteByAnim.set(anim, name);
            }
        }

        this.levelUpSpotanims.clear();
        this.levelUpSpotanims.add(SpotanimType.getId('levelup_anim'));

        foods.clear();
        const table = DbTableType.getId('consume_table');
        const hitpoints = PlayerStat.HITPOINTS;
        for (const row of table !== -1 ? DbRowType.getInTable(table) : []) {
            const heals = (row.columnValues[CONSUME_HEAL] ?? []) as number[];
            // stat, constant, percentage
            let healed = 0;
            for (let i = 0; i + 2 < heals.length; i += 3) {
                if (heals[i] === hitpoints) {
                    healed += heals[i + 1];
                }
            }
            for (const obj of (row.columnValues[CONSUME_OBJ] ?? []) as number[]) {
                if (healed > 0 && ObjType.get(obj)?.iop?.[0]?.toLowerCase() === 'eat') {
                    foods.set(obj, healed);
                }
            }
        }
    }
}

export default new Lore();
