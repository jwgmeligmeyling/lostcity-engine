import { findAcquaintance, findPlayer } from '#/bots/cortex/people.js';
import { did, didNot, parameters, text, Tool } from '#/bots/cortex/Tool.js';
import World from '#/engine/World.js';
import { toBase37 } from '#/util/JString.js';

const remember: Tool = {
    name: 'remember',
    description: 'Remember something for later: a fact about a player, or what you are working towards yourself.',
    parameters: parameters(
        {
            player: text('Who it is about. Leave out when it is your own new goal.'),
            note: text('What to remember, in a few words. For example "is saving for a rune plate".')
        },
        'note'
    ),
    run(bot, input) {
        const note = input.text('note').slice(0, 120);
        if (!note) {
            return did();
        }
        if (!input.text('player')) {
            bot.memory.goal = note;
            return did(`your goal is now: ${note}`);
        }
        // they may have left already
        const name = findAcquaintance(bot, input.text('player'));
        if (!name) {
            return didNot(`you do not know anybody called ${input.text('player')}`);
        }
        bot.memory.note(name, note);
        return did();
    }
};

const befriend: Tool = {
    name: 'add_friend',
    description: 'Put a player on your friends list, so that you can see when they are online. For people you like and have talked with for a while.',
    parameters: parameters({ player: text('Name of the player.') }, 'player'),
    run(bot, input) {
        const player = findPlayer(bot, input.text('player'), true);
        if (!player) {
            return didNot(`${input.text('player')} is not online`);
        }
        bot.memory.meet(player.displayName).friend = true;
        bot.memory.feel(player.displayName, 0.3);
        World.bots?.switchboard.addFriend(bot.player, toBase37(player.username));
        return did(`you added ${player.displayName} to your friends list`);
    }
};

export default [remember, befriend];
