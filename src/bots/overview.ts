import type Bot from '#/bots/Bot.js';
import type BotManager from '#/bots/BotManager.js';
import { placeName } from '#/bots/cortex/situation.js';
import World from '#/engine/World.js';

function overviewOf(bot: Bot) {
    const { player, persona, life, party, memory, cortex, mind } = bot;
    return {
        name: player.displayName,
        kind: persona.archetype,
        level: player.combatLevel,
        place: placeName(player),
        at: [player.x, player.z, player.level],
        doing: life.doing,
        busyWith: mind.focus && mind.focus.name !== 'life' ? mind.focus.name : null,
        team: [...party.members].map(name => World.getPlayerByUsername(name)?.displayName ?? name),
        goal: memory.goal,
        lately: cortex.journal.read(8)
    };
}

/** Who is in the world, what they are up to and what it costs to have them think. */
export function overview(manager: BotManager) {
    const { tank } = manager;
    return {
        online: manager.bots.length,
        target: manager.target,
        model: tank.model?.label ?? null,
        thinking: tank.isAvailable,
        summary: tank.toString(),
        stats: tank.stats,
        players: manager.bots.filter(bot => bot.player.slot !== -1).map(overviewOf)
    };
}
