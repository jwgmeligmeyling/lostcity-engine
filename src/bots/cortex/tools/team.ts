import type Bot from '#/bots/Bot.js';
import { findPlayer } from '#/bots/cortex/people.js';
import { whereabouts } from '#/bots/cortex/situation.js';
import { did, didNot, learned, Outcome, parameters, text, Tool } from '#/bots/cortex/Tool.js';
import { npcDebugName } from '#/bots/ids.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { canBeFought, isClaimed, isDown, isMulti, isOccupied, nameOf, objection, opponentOf, threat } from '#/bots/party/assist.js';
import { prospects, quarryIn } from '#/bots/party/plan.js';
import type Npc from '#/engine/entity/Npc.js';
import type Player from '#/engine/entity/Player.js';

/** The same for who is not online and who we do not know the whereabouts of, because we can not tell the difference. */
const NOT_AROUND = (name: string) => didNot(`you do not see anybody called "${name}" and they did not contact you. If you know them, whisper to them to ask if they want company`);

/** Goes along with somebody, who can be far away if they told us where they are. */
function goAlongWith(bot: Bot, other: Player, options: { lead?: boolean; joins: boolean; plan?: string }): Outcome | null {
    if (!options.lead && !bot.eyes.sees(other) && !bot.legs.canReach(other)) {
        return didNot(`${other.displayName} is ${whereabouts(other)} and you can not get there`);
    }
    bot.party.join(other, options);
    return null;
}

const teamUp: Tool = {
    name: 'team_up',
    description:
        'Do things together with another player from now on: go where they go, fight what they fight, work next to them, share food. All of that goes by itself, until one of you leaves. Use it when somebody asked you to come along, follow or help them and you feel like it, or when they agreed to come with you.',
    parameters: parameters(
        {
            player: text('Name of the player.'),
            plan: text('What you are going to do together, if you agreed on that, for example "hunt blue dragons". You bring what that takes.'),
            leader: text('Who decides where to go: "them" when you go along with them, "you" when they come along with you. Leave out for "them".', ['them', 'you'])
        },
        'player'
    ),
    run(bot, input) {
        const other = findPlayer(bot, input.text('player'), true);
        // whoever is not here has to ask for it themselves, or we would lead anybody to anybody
        if (!other || !(bot.eyes.sees(other) || bot.party.isMember(other) || bot.cortex.hasHeardFrom(other))) {
            return NOT_AROUND(input.text('player'));
        }
        const lead = input.text('leader') === 'you';
        const known = bot.party.isMember(other);
        // "to hunt dragons" is how it reads best
        const plan = input
            .text('plan')
            .replace(/^to /i, '')
            .replace(/[.!]+$/, '');
        const quarry = plan ? quarryIn(plan) : null;
        // looked at first, because we are on our way after this
        const concerns = quarry && prospects(bot, quarry);
        const problem = goAlongWith(bot, other, { lead, joins: true, plan });
        if (problem) {
            return problem;
        }
        const name = other.displayName;
        const deal = bot.party.isFollowing ? `and go along with them${bot.eyes.sees(other) ? '' : `, they are ${whereabouts(other)} now`}` : 'who comes along with you';
        const outcome = `you ${known ? 'are' : 'became'} a team with ${name}${bot.party.isFollowing ? ' ' : ', '}${deal}${plan ? `. The plan: ${plan}` : ''}`;
        return concerns ? learned(`${outcome}. ${concerns}. ${name} does not know that yet`) : did(outcome);
    }
};

const follow: Tool = {
    name: 'follow',
    description: 'Walk behind another player wherever they go, for example because they want to show you something. When you want to fight or work together, use team_up instead.',
    parameters: parameters({ player: text('Name of the player.') }, 'player'),
    run(bot, input) {
        const { party } = bot;
        const other = findPlayer(bot, input.text('player')) ?? findPlayer(bot, input.text('player'), true);
        if (!other || (!bot.eyes.sees(other) && !party.isMember(other))) {
            return didNot(`you do not see anybody called "${input.text('player')}"`);
        }
        const friends = party.isMember(other);
        return goAlongWith(bot, other, { joins: friends }) ?? did(party.isFollowing ? `you walk along with ${other.displayName}` : `${other.displayName} is already following you, so you decide where to go`);
    }
};

/** Monsters around us that go by a name. */
function monstersCalled(bot: Bot, wanted: string): Npc[] {
    const { eyes } = bot;
    const known = Lexicon.findMonster(wanted)?.value ?? [];
    const singular = wanted.toLowerCase().replace(/s$/, '');
    return eyes.npcs(npc => eyes.isAlive(npc) && (known.includes(npcDebugName(npc.type)) || nameOf(npc) === singular));
}

function attackPlayer(bot: Bot, other: Player): Outcome {
    const reason = isDown(other) ? `${other.displayName} is already dying` : objection(bot, other);
    if (reason) {
        return didNot(`you can not attack ${other.displayName}: ${reason}`);
    }
    if (isOccupied(bot, other)) {
        return didNot(`${other.displayName} is fighting somebody else and it is one against one here, so you have to wait your turn`);
    }
    bot.party.attack(other);
    return did(`you go and attack ${other.displayName}`);
}

const attack: Tool = {
    name: 'attack',
    description: 'Attack a monster close to you, or a player when you are in the wilderness. The others in your team help you with it. To kill monsters for a longer time, use "do" with combat.',
    parameters: parameters({ target: text('Name of the monster or player.') }, 'target'),
    run(bot, input) {
        const wanted = input.text('target');
        const { eyes, party } = bot;
        const somebody = findPlayer(bot, wanted);
        if (somebody?.displayName.toLowerCase() === wanted.toLowerCase()) {
            return attackPlayer(bot, somebody);
        }
        const around = monstersCalled(bot, wanted);
        if (around.length === 0) {
            return somebody ? attackPlayer(bot, somebody) : didNot(`there is no "${wanted}" near you`);
        }
        const targets = around.filter(canBeFought);
        if (targets.length === 0) {
            return didNot(`the ${nameOf(around[0])} can not be attacked`);
        }
        const free = targets.filter(npc => !isClaimed(bot, npc));
        if (free.length === 0) {
            return didNot(`it is too crowded, somebody else is fighting ${targets.length === 1 ? `the ${nameOf(targets[0])}` : `every ${nameOf(targets[0])} here`} already`);
        }
        const friends = eyes.players(other => party.isMember(other));
        const reachable = free.filter(npc => eyes.canSee(npc) || bot.legs.canReach(npc));
        // where that is possible everybody goes for the same one
        const target = reachable.find(npc => isMulti(npc) && friends.some(friend => opponentOf(friend) === npc)) ?? eyes.nearest(reachable);
        if (!target) {
            return didNot(`you can not get to the ${nameOf(free[0])}`);
        }
        const danger = threat(bot, target, friends);
        if (danger) {
            return didNot(danger);
        }
        party.attack(target);
        return did(`you go and attack the ${nameOf(target)}`);
    }
};

const leaveTeam: Tool = {
    name: 'leave_team',
    description: 'Stop going along with the others and go your own way again. Say something to them before you leave.',
    parameters: parameters({}),
    run(bot) {
        const names = [...bot.party.members];
        if (names.length === 0) {
            return didNot('you are not in a team');
        }
        bot.party.leave();
        return did('you left the team and go your own way now');
    }
};

export default [teamUp, follow, attack, leaveTeam] satisfies Tool[];
