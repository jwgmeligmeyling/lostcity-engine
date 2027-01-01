import { chance, draw, pick } from '#/bots/persona/dice.js';
import { Persona } from '#/bots/persona/Persona.js';
import { TOWNS } from '#/bots/nav/places.js';

const LEAGUE: Record<Persona['archetype'], number> = { newbie: 0, casual: 1, skiller: 1.5, merchant: 1.5, fighter: 2, ranger: 2, mage: 2, pker: 2, quester: 2.5, veteran: 3.5, legend: 4.5 };

/** Things somebody really likes. */
const favourites = (persona: Persona): string[] => Object.keys(persona.tastes).filter(activity => persona.tastes[activity] >= 2);
const shared = (a: Persona, b: Persona): string[] => favourites(a).filter(activity => (b.tastes[activity] ?? 0) >= 2);

/** How likely two people are to know each other. */
function chemistry(a: Persona, b: Persona): number {
    const apart = Math.abs(LEAGUE[a.archetype] - LEAGUE[b.archetype]);
    // beginners have not had the time to meet many people
    const known = b.archetype === 'newbie' ? 0.3 : 1;
    return (known * (0.3 + shared(a, b).length + (a.home === b.home ? 1 : 0)) * (0.3 + b.friendly)) / (1 + apart * apart);
}

/** Picks who a new face already knows. Everybody ends up with about twice as many friends as they pick. */
export function chooseFriends(persona: Persona, others: Persona[]): Persona[] {
    const wanted = Math.round((persona.archetype === 'newbie' ? 1 : 4) * (persona.friendly * 0.6 + persona.chatty * 0.6) * (0.4 + Math.random()));
    const friends: Persona[] = [];
    const strangers = others.filter(other => other.name !== persona.name);
    while (friends.length < Math.min(wanted, strangers.length)) {
        const friend = draw(strangers, other => (friends.includes(other) ? 0 : chemistry(persona, other)));
        if (!friend) {
            break;
        }
        friends.push(friend);
    }
    return friends;
}

const DOING: Record<string, string> = {
    woodcutting: 'cut wood together',
    fishing: 'fish at the same spot',
    mining: 'share rocks in the mines',
    cooking: 'cook together and laugh about who burns more',
    firemaking: 'light long rows of fires together',
    smithing: 'share a furnace and an anvil',
    fletching: 'fletch and talk',
    crafting: 'swap hides and gems',
    herblore: 'swap herbs',
    runecrafting: 'run essence together',
    training: 'train together',
    'boss trip': 'go on boss trips together',
    'high alching': 'stand in the bank together turning things to gold',
    merchanting: 'do business',
    pking: 'go into the wilderness together',
    duelling: 'duel each other for fun',
    thieving: 'pick pockets together',
    agility: 'race each other on the agility course',
    'hanging out': 'just hang around together'
};

/** What two friends remember of each other. True for both of them. */
export function describeBond(a: Persona, b: Persona): string {
    const activity = pick(shared(a, b));
    if (activity && DOING[activity] && chance(0.4)) {
        return `you often ${DOING[activity]}`;
    }
    if (a.home === b.home && chance(0.3)) {
        return `you know each other from ${TOWNS[a.home]?.name ?? 'around'}`;
    }
    return pick([
        'you helped each other with a quest once',
        'you met when you both died to the same monster',
        'you have an old joke about cabbages that nobody else gets',
        'you met at a drop party and split what you got',
        'you race each other for levels',
        'you lend each other things and always get them back',
        'you met because you kept clicking on the same tree',
        'you once walked all over the map together to see what is there',
        'you started playing around the same time',
        'you once traded in a hurry and both forgot what for',
        'you argue about everything and like it'
    ]);
}
