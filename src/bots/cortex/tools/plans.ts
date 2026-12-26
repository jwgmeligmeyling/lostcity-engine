import { findPlayer } from '#/bots/cortex/people.js';
import { did, didNot, integer, parameters, SAY, text, Tool } from '#/bots/cortex/Tool.js';
import { Activity } from '#/bots/life/Activity.js';
import { activities } from '#/bots/life/activities/index.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { until } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { goAfter } from '#/bots/party/company.js';
import { dealingWith } from '#/bots/skills/deals.js';
import World from '#/engine/World.js';

/** What people, and language models, call things that have another name here. */
const ALSO_KNOWN_AS: Record<string, string> = {
    attack: 'training',
    attacking: 'training',
    fight: 'training',
    fighting: 'training',
    kill: 'training',
    killing: 'training',
    chop: 'woodcutting',
    chopping: 'woodcutting',
    sell: 'merchanting',
    selling: 'merchanting',
    buy: 'shopping',
    buying: 'shopping',
    duel: 'duelling',
    pickpocketing: 'thieving',
    stealing: 'thieving',
    chat: 'hanging out',
    chatting: 'hanging out',
    talking: 'hanging out'
};

/** Finds an activity by name, or by what it is about: "willows" for woodcutting. */
function findActivity(name: string, options: Activity[]): Activity | null {
    const said = name.toLowerCase().trim();
    const wanted = ALSO_KNOWN_AS[said] ?? said;
    const stem = (word: string) => word.replace(/(ing|s|e)$/, '');
    return (
        activities.find(activity => activity.name === wanted) ??
        options.find(activity => stem(activity.name) === stem(wanted) || activity.tags.includes(wanted)) ??
        activities.find(activity => wanted.includes(activity.name) || activity.name.includes(wanted)) ??
        null
    );
}

const start: Tool = {
    name: 'do',
    // the activities are not there yet when this is read
    get description() {
        return `Go and do something else for a while: ${activities.map(({ name }) => name).join(', ')}.`;
    },
    parameters: parameters(
        {
            ...SAY,
            activity: text('One of these.'),
            target: text('What to cut, catch, kill or make, for example "willow" or "hill giants".'),
            place: text('Where, for example "Draynor".'),
            amount: integer('Stop after this many.')
        },
        'activity'
    ),
    run(bot, input) {
        const options = bot.life.options().map(option => option.activity);
        const activity = findActivity(input.text('activity'), options);
        if (!activity) {
            return didNot(`you do not know how to do "${input.text('activity')}", choose one of: ${options.map(option => option.name).join(', ')}`);
        }
        if (!options.includes(activity)) {
            return didNot(`${activity.name} is not something you can do at the moment`);
        }
        const place = input.text('place') ? Lexicon.findPlace(input.text('place')) : null;
        if (input.text('place') && !place) {
            return didNot(`you do not know where "${input.text('place')}" is`);
        }
        const amount = input.number('amount');
        const { party } = bot;
        const alone = party.isFollowing;
        bot.life.start(activity, { target: input.text('target') || undefined, place: place?.value, amount: amount && amount > 0 ? amount : undefined });
        party.goOnErrand(activity);
        const company = alone ? ', by yourself. You go back to the others when you are done, or use leave_team to go your own way' : party.members.size > 0 ? ' and the others come along with you' : '';
        return did(`you decided to go ${[activity.name, input.text('target'), place ? `at ${place.value.name}` : ''].filter(part => part).join(' ')}${company}`);
    }
};

const go: Tool = {
    name: 'go',
    description: 'Walk to a place or a player, and wait there for a bit.',
    parameters: parameters({ ...SAY, to: text('Name of the place or player.') }, 'to'),
    run(bot, input) {
        const wanted = input.text('to');
        const { party, legs, eyes, mind } = bot;
        const somebody = findPlayer(bot, wanted) ?? [...party.members].map(name => findPlayer(bot, name, true)).find(member => member?.displayName.toLowerCase() === wanted.toLowerCase());
        const place = somebody ? { x: somebody.x, z: somebody.z, level: somebody.level, name: somebody.displayName } : Lexicon.findPlace(wanted)?.value;
        if (!place) {
            return didNot(`you do not know where "${wanted}" is`);
        }
        if (!legs.canReach(place)) {
            return didNot(`you can not get to ${place.name}`);
        }
        if (somebody && party.isLeader(somebody)) {
            party.goAlong();
            return did(`you go back to ${somebody.displayName} and stay with them`);
        }
        if (party.isFollowing) {
            party.goAhead(place);
            return did(`you go ahead to ${place.name} and wait for the others there`);
        }
        mind.cancel('going somewhere');
        mind.interrupt({
            name: 'going somewhere',
            priority: Priority.SOCIAL,
            *flow() {
                const close = () => !somebody || (eyes.sees(somebody) && eyes.distanceTo(somebody) <= 2);
                let arrived = yield* legs.goTo(place, { radius: somebody ? 2 : 3 });
                for (let tries = 0; somebody && arrived && !close() && tries < 5; tries++) {
                    // they did not stand still either
                    arrived = yield* goAfter(bot, somebody, close);
                }
                arrived &&= close();
                bot.cortex.journal.add(arrived ? `you arrived at ${place.name}` : `you did not make it to ${place.name}`);
                if (arrived) {
                    yield* until(() => false, 60);
                }
            }
        });
        return did(`you are on your way to ${place.name}`);
    }
};

const stop: Tool = {
    name: 'stop',
    description: 'Stop what you are doing and stay where you are.',
    parameters: parameters({ ...SAY }, 'say'),
    run(bot) {
        const { mind, party, life, hands } = bot;
        const { focus } = mind;
        const partner = dealingWith(bot);
        party.standDown();
        const along = party.isFollowing;
        if (focus && focus.name !== 'life' && focus.name !== 'company' && focus.priority < Priority.EVENT) {
            mind.cancel(focus.name);
        } else if (!along) {
            life.stop();
        }
        if (along) {
            party.hold();
        }
        hands.stop();
        if (partner && dealingWith(bot) === null) {
            // they are waiting for us
            return did(`you called off the trade with ${World.getPlayerByUsername(partner)?.displayName ?? partner}, so tell them`);
        }
        return did(along ? 'you stay here while the others go on' : 'you stopped what you were doing');
    }
};

export default [start, go, stop];
