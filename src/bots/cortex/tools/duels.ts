import { findPlayer } from '#/bots/cortex/people.js';
import { did, didNot, integer, parameters, text, Tool } from '#/bots/cortex/Tool.js';
import { isArena, isPit } from '#/bots/lore/arena.js';
import { arrange, challengers, coinsUp, duellingWith } from '#/bots/skills/duels.js';
import Environment from '#/util/Environment.js';

/** Nobody bets the farm, no matter how sure they are. */
const SHARE = 0.25;

const duel: Tool = {
    name: 'duel',
    description: 'Fight a player for fun at the Duel Arena in Al Kharid: accepts their challenge, or challenges them. Nobody loses items there, only the stake. While the duel screen is open, call it again to change your stake.',
    parameters: parameters({ player: text('Name of the player.'), stake: integer('Coins that you put up. The other has to put up as much. Leave out for a friendly match.') }, 'player'),
    run(bot, input) {
        const { player, pack } = bot;
        const opponent = findPlayer(bot, input.text('player'));
        if (!opponent) {
            return didNot(`you do not see anybody called ${input.text('player') || 'that'} around here`);
        }
        const name = opponent.displayName;
        const current = duellingWith(bot);
        if (!Environment.node.members) {
            return didNot('there are no duels in this world, they are only for members');
        }
        if (isPit(player)) {
            return didNot(`you are already in the middle of a duel${current ? ` with ${current.displayName}` : ''}`);
        }
        if (current && current !== opponent) {
            return didNot(`you are already busy with a duel against ${current.displayName}. Finish that first, or use stop`);
        }
        if (!isArena(player) || !isArena(opponent)) {
            return didNot(`you can only duel at the Duel Arena in Al Kharid, and ${isArena(player) ? `${name} is` : 'you are'} not there`);
        }

        const stake = Math.max(0, input.number('stake') ?? 0);
        const carried = pack.coins + coinsUp(player);
        const total = pack.wealth + coinsUp(player);
        if (stake > carried) {
            return didNot(`you only have ${carried} coins with you, so you can not put up ${stake}`);
        }
        if (stake > Math.max(1000, total * SHARE)) {
            return didNot(`${stake} coins is more than you want to risk in a duel. You have ${total} in total`);
        }

        const accepts = challengers(bot).includes(opponent);
        arrange(bot, opponent, { stake });
        const bet = stake > 0 ? `for ${stake} coins` : 'without a stake';
        return did(current ? `you changed the duel with ${name}: ${bet}` : accepts ? `you accept the challenge of ${name}, ${bet}` : `you challenge ${name} to a duel, ${bet}`);
    }
};

export default [duel];
