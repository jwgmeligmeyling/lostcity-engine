import Crowd from '#/bots/atlas/Crowd.js';
import { Spot, SPOTS, spotsOf } from '#/bots/atlas/spots.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import type Bot from '#/bots/Bot.js';
import { varpId } from '#/bots/ids.js';
import { Order } from '#/bots/life/Activity.js';
import { activities } from '#/bots/life/activities/index.js';
import WorldNav from '#/bots/nav/WorldNav.js';
import { draw, pick, shuffle } from '#/bots/persona/dice.js';
import { Job, jobsAt, likeliest, promise } from '#/bots/persona/trades.js';
import { habitats, Hunt, outlook } from '#/bots/skills/hunt.js';
import { journey } from '#/bots/skills/journey.js';
import { capacityOf } from '#/bots/skills/spots.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import Environment from '#/util/Environment.js';

/** What somebody was in the middle of when we first look at them. */
export interface Scene {
    /** Name of an activity, and what exactly they do of that. */
    activity: string;
    order: Order;
    spot: Spot;
    job?: Job;
    hunt?: Hunt;
    /** What it takes to get out of there: a key for the door, coins for the boat. */
    fare: ReadonlyMap<string, number>;
}

/** A pastime, how many people are busy with it at any moment, and where they do it. */
interface Pastime {
    activity: string;
    share: number;
    members?: boolean;
    spots: () => Spot[];
    /** How sensible a spot is for somebody, 0 when they have no business there. */
    fits?: (spot: Spot, bot: Bot) => number;
    /** Name of the table with the possibilities, for skills. */
    trade?: string;
}

const hubs = (): Spot[] => spotsOf('hub').filter(({ id }) => id.endsWith('_bank'));
const squares = (): Spot[] => spotsOf('hub').filter(({ id }) => !['hub_tanner_al_kharid', 'hub_canifis', 'hub_shantay', 'hub_varrock_aubury'].includes(id));

/** Busy banks attract traders and everybody who wants to be seen. */
const POPULAR: Record<string, number> = {
    hub_varrock_west_bank: 7,
    hub_varrock_square: 2,
    hub_varrock_east_bank: 2.5,
    hub_falador_east_bank: 3,
    hub_falador_west_bank: 1.2,
    hub_edgeville_bank: 2,
    hub_draynor_bank: 2,
    hub_seers_bank: 2.2,
    hub_lumbridge_castle: 1.8,
    hub_falador_park: 1.4
};
const popular = (spot: Spot): number => POPULAR[spot.id] ?? 1;
/** There is more room in front of a bank than around a few trees. */
const roomAt = (spot: Spot): number => (spot.kind === 'hub' ? 7 + popular(spot) * 2 : capacityOf(spot));
const level = (bot: Bot, stat: PlayerStat): number => bot.player.baseLevels[stat];

/** Something that gives a decent fight without being the end of it, going by what they think of it themselves. */
function suitablePrey(spot: Spot, bot: Bot): number {
    const [best] = outlook(bot);
    const hunt = huntAt(spot, bot);
    // the wilderness is not a place where you relax
    return hunt && hunt.merit > best.merit * 0.3 ? (hunt.merit / best.merit) ** 1.5 * (spot.wilderness > 0 ? 0.12 : 1) : 0;
}

/** Where to find each kind of monster, worked out once. */
const grounds: Map<string, Set<Spot>> = new Map();

function huntAt(spot: Spot, bot: Bot): Hunt | undefined {
    return outlook(bot).find(({ quarry }) => {
        let places = grounds.get(quarry.name);
        if (!places) {
            places = new Set(habitats(quarry));
            grounds.set(quarry.name, places);
        }
        return places.has(spot);
    });
}

const PASTIMES: Pastime[] = [
    { activity: 'woodcutting', share: 1.3, trade: 'woodcutting', spots: () => spotsOf('tree') },
    { activity: 'fishing', share: 1.2, trade: 'fishing', spots: () => spotsOf('fish') },
    { activity: 'mining', share: 1.1, trade: 'mining', spots: () => spotsOf('rock').filter(({ id }) => !['mine_essence', 'mine_crafting_guild', 'mine_heroes_guild', 'mine_legends'].includes(id)) },
    { activity: 'cooking', share: 0.35, trade: 'cooking', spots: () => spotsOf('range').filter(({ minLevel }) => minLevel <= 1) },
    { activity: 'smelting', share: 0.3, trade: 'smelting', spots: () => spotsOf('furnace') },
    { activity: 'smithing', share: 0.35, trade: 'smithing', spots: () => spotsOf('anvil') },
    { activity: 'fletching', share: 0.3, members: true, trade: 'fletching', spots: hubs, fits: popular },
    { activity: 'crafting', share: 0.12, trade: 'spinning', spots: () => spotsOf('spin', 'spinningwheel') },
    { activity: 'crafting', share: 0.2, trade: 'crafting', spots: hubs, fits: popular },
    { activity: 'herblore', share: 0.12, members: true, trade: 'herblore', spots: hubs, fits: spot => (spot.members ? 1 : 0.5) },
    { activity: 'runecrafting', share: 0.3, trade: 'runecrafting', spots: () => spotsOf('altar'), fits: (_, bot) => (bot.player.vars[varpId('runemysteries')] >= 6 ? 1 : 0) },
    { activity: 'firemaking', share: 0.12, trade: 'firemaking', spots: hubs },
    { activity: 'training', share: 2.6, spots: () => spotsOf('monster').filter(({ id }) => id !== 'mob_lesser_wizard_tower'), fits: suitablePrey },
    { activity: 'high alching', share: 0.2, spots: hubs, fits: (spot, bot) => (level(bot, PlayerStat.MAGIC) >= 55 ? popular(spot) : 0) },
    { activity: 'agility', share: 0.3, members: true, spots: () => spotsOf('agility').filter(({ id }) => id !== 'agility_brimhaven'), fits: agile },
    { activity: 'thieving', share: 0.35, members: true, spots: () => spotsOf('thieve'), fits: (spot, bot) => (spot.minLevel <= level(bot, PlayerStat.THIEVING) ? 0.15 + spot.minLevel / level(bot, PlayerStat.THIEVING) : 0) },
    { activity: 'pking', share: 0.5, spots: () => spotsOf('pvp').filter(({ id }) => id !== 'pvp_mage_bank_lever'), fits: ({ minLevel, wilderness }, { player }) => (player.combatLevel < Math.max(20, minLevel) ? 0 : 1 / (1 + wilderness / 6)) },
    { activity: 'duelling', share: 0.35, members: true, spots: () => SPOTS.filter(({ id }) => id === 'mini_duel_arena'), fits: (_, bot) => (bot.player.combatLevel >= 25 ? 1 : 0) },
    { activity: 'merchanting', share: 1.1, spots: hubs, fits: popular },
    { activity: 'shopping', share: 0.15, spots: squares, fits: popular },
    { activity: 'hanging out', share: 1, spots: squares, fits: popular }
];

/** The courses are no secret, but the barbarians only let in who drank with them. */
function agile(spot: Spot, bot: Bot): number {
    const agility = level(bot, PlayerStat.AGILITY);
    const isWelcome = spot.id !== 'agility_barbarian' || bot.player.vars[varpId('barcrawl')] === 2;
    return isWelcome && spot.minLevel <= agility ? (0.15 + spot.minLevel / agility) * (spot.wilderness > 0 ? 0.3 : 1) : 0;
}

/** Those who just arrived do not know much of the world yet: it ends a few towns away from Lumbridge. */
function strange(spot: Spot, { player, persona }: Bot): number {
    if (persona.archetype !== 'newbie') {
        return player.combatLevel < 20 && spot.members ? 0.3 : 1;
    }
    const away = distance({ x: spot.x, z: spot.z % 6400 }, LUMBRIDGE);
    return ((spot.members ? 0.05 : 1) * (spot.wilderness > 0 ? 0.1 : 1)) / (1 + (away / 150) ** 2);
}

const LUMBRIDGE: Place = { x: 3222, z: 3219, level: 0 };

/** The middle of the world, as far as getting around is concerned. */
const CROSSROADS: Place = { x: 3212, z: 3424, level: 0 };

/** Where people can stand, worked out once per place. Empty when there is no way out of there. */
const floors: Map<string, Place[]> = new Map();

function floorOf(spot: Spot): Place[] {
    const known = floors.get(spot.id);
    if (known) {
        return known;
    }
    const { level } = spot;
    const tiles: Place[] = [];
    let centre = -1;
    for (let away = 0; away <= 4 && centre === -1; away++) {
        for (let dx = -away; dx <= away && centre === -1; dx++) {
            for (let dz = -away; dz <= away && centre === -1; dz++) {
                centre = WorldNav.nodeAt(spot.x + dx, spot.z + dz, level);
            }
        }
    }
    if (centre !== -1 && WorldNav.plan(WorldNav.centre(centre), CROSSROADS, { combatLevel: 126, fearless: true, canUse: () => true })) {
        let areas = new Set([centre]);
        for (let reach = 0; reach < spot.radius; reach += 8) {
            areas = WorldNav.surroundings([...areas]);
        }
        for (let x = spot.x - spot.radius; x <= spot.x + spot.radius; x++) {
            for (let z = spot.z - spot.radius; z <= spot.z + spot.radius; z++) {
                if (areas.has(WorldNav.nodeAt(x, z, level))) {
                    tiles.push({ x, z, level });
                }
            }
        }
    }
    floors.set(spot.id, tiles);
    return tiles;
}

/** Takes a look around the world beforehand, so that the first people do not have to wait for it. */
export function scoutAhead(): void {
    PASTIMES.forEach(({ spots }) => spots().forEach(floorOf));
}

/** A free tile at a spot, or null when nobody can stand there. */
export function tileAt(spot: Spot, isTaken: (place: Place) => boolean): Place | null {
    const tiles = floorOf(spot);
    for (let attempt = 0; attempt < 12 && tiles.length > 0; attempt++) {
        const tile = pick(tiles);
        // people keep to the middle of a square, but spread out over a field
        if ((spot.kind !== 'hub' || distance(tile, spot) <= spot.radius * Math.random() + 2) && !isTaken(tile)) {
            return tile;
        }
    }
    return null;
}

/** A tile at some other place around the corner, for when there are eyes on a spot: they are only just arriving. */
export function tileNear(spot: Spot, isTaken: (place: Place) => boolean): Place | null {
    const surface = { ...spot, z: spot.z % 6400 };
    const corners = SPOTS.filter(other => other !== spot && other.level === 0 && other.z < 6400 && other.wilderness === 0 && other.kind !== 'pvp' && distance(other, surface) <= 80);
    for (const corner of shuffle(corners).slice(0, 8)) {
        const tile = tileAt(corner, isTaken);
        if (tile) {
            return tile;
        }
    }
    return null;
}

/** Decides what somebody has been doing lately, and thereby where they are. */
export function chooseScene(bot: Bot): Scene | null {
    const { persona, player } = bot;
    const { members } = Environment.node;
    const possible = PASTIMES.filter(({ activity, members: forMembers }) => (members || !forMembers) && activities.some(({ name }) => name === activity));
    const home = persona.home.replace(' ', '_');

    for (let attempt = 0; attempt < 6; attempt++) {
        const pastime = draw(possible, ({ activity, share }) => share * (persona.tastes[activity] ?? 1));
        if (!pastime) {
            return null;
        }
        const { activity, trade, fits } = pastime;
        const spot = draw(pastime.spots(), spot => {
            const crowded = Crowd.at(spot.id) / roomAt(spot);
            if ((spot.members && !members) || crowded >= 1 || floorOf(spot).length === 0) {
                return 0;
            }
            const suits = (fits?.(spot, bot) ?? 1) * (trade ? promise(trade, player.baseLevels, spot) : 1);
            return suits * strange(spot, bot) * (spot.famous ? 1 : 0.3) * (1 - crowded * 0.7) * Crowd.pull(spot) * (spot.id.includes(home) ? 1.8 : 1);
        });
        const way = spot && journey(bot, CROSSROADS, floorOf(spot)[0]);
        if (!spot || !way) {
            continue;
        }

        const scene: Scene = { activity, spot, order: { place: spot }, fare: way.fare };
        if (activity === 'training') {
            const hunt = huntAt(spot, bot)!;
            return { ...scene, hunt, order: { place: spot, target: hunt.quarry.name } };
        }
        const job = trade && likeliest(jobsAt(trade, player.baseLevels, spot));
        if (!job) {
            return scene;
        }
        // an altar is not where the ruins are
        return { ...scene, job, order: activity === 'runecrafting' ? { target: job.name } : { place: spot, target: job.name } };
    }
    return null;
}
