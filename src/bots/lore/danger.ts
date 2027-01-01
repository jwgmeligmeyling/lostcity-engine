import type Bot from '#/bots/Bot.js';
import { npcName } from '#/bots/ids.js';
import { breathesFire } from '#/bots/lore/odds.js';
import { opponentOf } from '#/bots/party/assist.js';
import { DRAGON_SHIELD } from '#/bots/skills/shield.js';
import NpcType from '#/cache/config/NpcType.js';
import Npc from '#/engine/entity/Npc.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** How much there is to fear from a monster, from nothing at all to certain death. */
export const Danger = { NONE: 0, LITTLE: 1, SOME: 2, MUCH: 3, DEADLY: 4 } as const;

const WORDS = ['no danger to {} at all', 'easy for {}', 'a fair fight for {}', 'dangerous for {}', 'way too strong for {}'];

/** A rule of thumb that every player knows: compare the levels. */
export function dangerOf(monster: NpcType, player: Player): number {
    const level = monster.vislevel;
    if (level <= 0 || monster.op?.[1] !== 'Attack') {
        return Danger.NONE;
    }
    const ratio = level / Math.max(3, player.combatLevel);
    // the strongest players fight what is twice their level, and there is nobody above level 126
    const deadly = player.combatLevel < 80 ? 1.7 : 2.5;
    const danger = ratio <= 0.25 ? Danger.NONE : ratio <= 0.6 ? Danger.LITTLE : ratio <= 1.05 ? Danger.SOME : ratio <= deadly ? Danger.MUCH : Danger.DEADLY;
    return breathesFire(monster) ? Math.max(danger, Danger.SOME) : danger;
}

/** Monsters around us that can be fought, strongest first: "8 goblins (level 2 to 5, no danger to you at all, but dangerous for Bob)". */
export function describeMonsters(bot: Bot, companion: Player | null, radius: number = 10): string[] {
    const kinds: Map<string, { count: number; types: Set<NpcType> }> = new Map();
    for (const npc of bot.eyes.npcs(npc => bot.eyes.distanceTo(npc) <= radius && bot.eyes.isAlive(npc))) {
        const name = npcName(npc.type).toLowerCase();
        const kind = kinds.get(name) ?? { count: 0, types: new Set() };
        kind.count++;
        kind.types.add(NpcType.get(npc.type));
        kinds.set(name, kind);
    }
    return [...kinds]
        .map(([name, { count, types }]) => {
            const fighters = [...types].filter(type => type.vislevel > 0 && type.op?.[1] === 'Attack');
            const called = count > 1 ? `${count}x ${name}` : name;
            if (fighters.length === 0) {
                return { level: 0, text: called };
            }
            const levels = fighters.map(type => type.vislevel);
            const [low, high] = [Math.min(...levels), Math.max(...levels)];
            // whatever we are fighting is not too strong for us, or we would not be here
            const isPrey = bot.player.target instanceof Npc && types.has(NpcType.get(bot.player.target.type));
            const mine = Math.min(isPrey ? Danger.MUCH : Danger.DEADLY, Math.max(...fighters.map(type => dangerOf(type, bot.player))));
            const theirs = companion ? Math.max(...fighters.map(type => dangerOf(type, companion))) : mine;
            const verdict = WORDS[mine].replace('{}', 'you') + (theirs > mine && theirs >= Danger.SOME ? `, but ${WORDS[theirs].replace('{}', companion!.displayName)}` : '');
            return { level: high, text: `${called} (level ${low === high ? low : `${low} to ${high}`}, ${verdict})` };
        })
        .sort((a, b) => b.level - a.level)
        .slice(0, 6)
        .map(({ text }) => text);
}

/** Whether we could die here, whatever it is that hits us. */
export const isHurt = ({ player }: Bot): boolean => player.levels[PlayerStat.HITPOINTS] / player.baseLevels[PlayerStat.HITPOINTS] < 0.4;

/** Whether there is something going on that is worth being afraid of. */
export function isInDanger(bot: Bot): boolean {
    const { player, eyes } = bot;
    if (isHurt(bot)) {
        return true;
    }
    if (eyes.players(other => opponentOf(other) === player).length > 0) {
        return true;
    }
    const isExposed = !bot.pack.wears(DRAGON_SHIELD);
    return eyes.npcs(npc => eyes.distanceTo(npc) <= 12 && eyes.isAlive(npc)).some(({ type }) => dangerOf(NpcType.get(type), player) >= Danger.MUCH || (isExposed && breathesFire(NpcType.get(type))));
}
