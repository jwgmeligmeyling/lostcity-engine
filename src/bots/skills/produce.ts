import { Bank } from '#/bots/atlas/banks.js';
import Crowd from '#/bots/atlas/Crowd.js';
import Shops from '#/bots/atlas/shops.js';
import { Spot } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { comId, locId, objId, objName } from '#/bots/ids.js';
import { Activity, Order, Session } from '#/bots/life/Activity.js';
import { findTarget, placesFor } from '#/bots/life/targets.js';
import { worth } from '#/bots/lore/prices.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { canUseBank, Load, nearestBank, restock } from '#/bots/skills/bank.js';
import { bankLoot, bankOf, bankTrip, calledAway, travel } from '#/bots/skills/gather.js';
import { undress } from '#/bots/skills/gear.js';
import { journey } from '#/bots/skills/journey.js';
import { goBuy, priceAt, shopSelling } from '#/bots/skills/shop.js';
import { chooseSpot } from '#/bots/skills/spots.js';
import ObjType from '#/cache/config/ObjType.js';
import { PlayerStatNameMap } from '#/engine/entity/PlayerStat.js';
import { Inventory } from '#/engine/Inventory.js';
import World from '#/engine/World.js';
import Environment from '#/util/Environment.js';

/** Where something has to be done: at a furnace, at a spinning wheel. */
export interface Station {
    /** Places that have one. */
    spots: readonly Spot[];
    /** Debug names of the thing to click there. */
    locs: readonly string[];
}

/** Something that can be made out of other things. */
export interface Recipe {
    /** What comes out, the way people say it: "steel bars", "yew longbows". */
    name: string;
    /** What it is called to be doing this, and having done it: "smelting", "smelted". */
    verbs: readonly [string, string];
    level: number;
    /** Experience for one. */
    xp: number;
    /** Debug name of what comes out. */
    product: string;
    /** How many of those at a time. One if left out. */
    yields?: number;
    /** How often it works out. Always if left out. */
    chance?: number;
    /** What goes into it, by debug name. Fractions are for things that last a while, like thread. */
    needs: Readonly<Record<string, number>>;
    /** Things to have at hand that are not used up. */
    tools?: readonly string[];
    /** Where to do it. Next to a bank if left out. */
    station?: Station;
    /** Things that we are not allowed to wear on our way there. */
    bans?(type: ObjType): boolean;
    /** How long one takes, in ticks. */
    pace: number;
    /** Why this account can not do it yet, whatever its level. */
    obstacle?(bot: Bot): string | null;
    /** Does it, with what is in the inventory. Returns when it stops, for whatever reason. */
    make(bot: Bot, task: Task): Flow<unknown>;
}

/** One go at a recipe. */
export interface Task {
    recipe: Recipe;
    spot: Spot | null;
    /** How many times to do it. */
    runs: number;
    /** There is more in the inventory than is needed, so the number matters. */
    exact: boolean;
    going(): boolean;
}

/** A skill that is about making things. */
export interface Craft {
    name: string;
    tags: string[];
    skill: number;
    /** On a free world there is no such skill. */
    members?: boolean;
    /** Everything there is to make, or what makes sense for this bot. */
    recipes(bot: Bot): readonly Recipe[];
}

/** Used up by the handful and cheap enough to go out and buy. Anything else has to come out of the bank. */
const SUPPLIES: ReadonlySet<string> = new Set([
    'thread',
    'feather',
    'ball_of_wool',
    'eye_of_newt',
    'vial_water',
    'vial_empty',
    'bolt',
    'bronze_arrowheads',
    'iron_arrowheads',
    'steel_arrowheads',
    'mithril_arrowheads',
    'adamant_arrowheads',
    'rune_arrowheads'
]);

/** Slots in an inventory. */
const POCKETS = 28;
/** As many as anybody bothers with in one go, for things that stack. */
const PLENTY = 500;
/** Attempts without any result before something must be wrong. */
const PATIENCE = 7;

const lower = (item: string) => objName(objId(item)).toLowerCase();
const isStackable = (item: string) => ObjType.get(objId(item)).stackable;
const yieldOf = (recipe: Recipe) => recipe.yields ?? 1;

/** What it takes to get past toll gates and onto boats. */
type Fare = ReadonlyMap<string, number>;
const NOTHING: Fare = new Map();

// ---- what do we have

const counted: WeakMap<Bot, { tick: number; items: Map<number, number> }> = new WeakMap();

/** Everything a bot carries or has in the bank, by item. Notes count as the real thing. */
function belongings(bot: Bot): Map<number, number> {
    const known = counted.get(bot);
    if (known?.tick === World.currentTick) {
        return known.items;
    }
    const items: Map<number, number> = new Map();
    const count = (inventory: Inventory) => {
        for (const item of inventory.items) {
            if (item) {
                const type = ObjType.get(item.id);
                const id = type.certtemplate !== -1 ? type.certlink : item.id;
                items.set(id, (items.get(id) ?? 0) + item.count);
            }
        }
    };
    count(bot.pack.inventory);
    count(bot.pack.bank);
    counted.set(bot, { tick: World.currentTick, items });
    return items;
}

const owned = (bot: Bot, item: string) => belongings(bot).get(objId(item)) ?? 0;

const prices: Map<string, number> = new Map();

/** What an item costs in a shop at best, or Infinity when nobody sells it. */
function shopPrice(bot: Bot, item: string): number {
    let price = prices.get(item);
    if (price === undefined) {
        const shops = Shops.selling(objId(item)).filter(shop => Shops.isOpenTo(bot, shop));
        price = Math.min(...shops.map(shop => Math.ceil(ObjType.get(objId(item)).cost * (shop.general ? 1.3 : 1))));
        prices.set(item, price);
    }
    return price;
}

function canGetTool(bot: Bot, tool: string): boolean {
    const { pack } = bot;
    if (pack.wears(tool) || owned(bot, tool) > 0) {
        return true;
    }
    const wealth = owned(bot, 'coins');
    const price = shopPrice(bot, tool);
    return price * 1.5 <= wealth && (price < 100 || price <= wealth / 3);
}

/** How many of something we could buy without spending more than half of what we have. */
const affordable = (bot: Bot, item: string) => (SUPPLIES.has(item) ? Math.floor(owned(bot, 'coins') / 2 / (shopPrice(bot, item) * 1.2)) : 0);

/** How many times a recipe can be followed with what is in the inventory. */
function runsInHand(bot: Bot, recipe: Recipe): number {
    const { pack } = bot;
    if (recipe.tools?.some(tool => !pack.has(tool) && !pack.wears(tool))) {
        return 0;
    }
    return Math.min(...Object.entries(recipe.needs).map(([item, count]) => (count < 1 ? pack.count(item) * Math.ceil(1 / count) : Math.floor(pack.count(item) / count))));
}

/** How many times a recipe can be followed with everything we own. */
const runsOwned = (bot: Bot, recipe: Recipe) => Math.min(...Object.entries(recipe.needs).map(([item, count]) => Math.floor(owned(bot, item) / count)));

/** Pieces of material in the inventory, not counting what lasts. Goes down whenever something is made, or goes wrong. */
const materials = (bot: Bot, recipe: Recipe) => Object.entries(recipe.needs).reduce((total, [item, count]) => total + (count < 1 ? 0 : bot.pack.count(item)), 0);

/** How many of those one of it takes. */
const materialsPerRun = (recipe: Recipe) => Object.values(recipe.needs).reduce((total, count) => total + (count < 1 ? 0 : count), 0);

/** How often a recipe can be followed with one inventory full of materials, and a few other things to bring along. */
function runsPerTrip(bot: Bot, recipe: Recipe, extra: Fare = NOTHING): number {
    const needs = Object.entries(recipe.needs);
    const loose = needs.filter(([item]) => !isStackable(item)).reduce((total, [, count]) => total + count, 0);
    const others = new Set([...(recipe.tools ?? []).filter(tool => !bot.pack.wears(tool)), ...needs.filter(([item]) => isStackable(item)).map(([item]) => item), ...extra.keys()]);
    const space = Math.max(loose, isStackable(recipe.product) ? 0 : yieldOf(recipe));
    return space === 0 ? PLENTY : Math.max(1, Math.floor((POCKETS - others.size) / space));
}

// ---- what can we make

/** Recipes by what comes out, to find out how to get from logs to a strung bow. */
const indexes: WeakMap<readonly Recipe[], Map<string, Recipe[]>> = new WeakMap();

function makersOf(recipes: readonly Recipe[], item: string): readonly Recipe[] {
    let index = indexes.get(recipes);
    if (!index) {
        index = new Map();
        for (const recipe of recipes) {
            index.set(recipe.product, [...(index.get(recipe.product) ?? []), recipe]);
        }
        indexes.set(recipes, index);
    }
    return index.get(item) ?? [];
}

const levelOf = (bot: Bot, craft: Craft) => Math.min(bot.player.levels[craft.skill], bot.player.baseLevels[craft.skill]);

/** Whether this world is one where something can be made. */
function isAvailable(craft: Craft, recipe: Recipe): boolean {
    const isForMembers = () => craft.members || [recipe.product, ...Object.keys(recipe.needs)].some(item => ObjType.get(objId(item)).members) || recipe.station?.spots.every(spot => spot.members);
    return Environment.node.members || !isForMembers();
}

/** Whether a bot knows how to make something and has the tools, whatever the materials. */
function isAble(bot: Bot, craft: Craft, recipe: Recipe): boolean {
    return recipe.level <= levelOf(bot, craft) && isAvailable(craft, recipe) && !recipe.obstacle?.(bot) && (recipe.tools ?? []).every(tool => canGetTool(bot, tool));
}

/** How many times something can be made with what we own, what we can make out of that, and what we can buy. */
function possibleRuns(bot: Bot, craft: Craft, recipe: Recipe, depth: number = 0): number {
    let runs = Infinity;
    for (const [item, count] of Object.entries(recipe.needs)) {
        let supply = owned(bot, item) + affordable(bot, item);
        if (depth < 3) {
            for (const maker of makersOf(craft.recipes(bot), item)) {
                if (isAble(bot, craft, maker)) {
                    supply += possibleRuns(bot, craft, maker, depth + 1) * yieldOf(maker);
                }
            }
        }
        runs = Math.min(runs, Math.floor(supply / count));
        if (runs === 0) {
            return 0;
        }
    }
    return runs;
}

/** Things that did not work out before, and until when to forget about them. */
const letdowns: WeakMap<Bot, Map<string, number>> = new WeakMap();

function giveUpOn(bot: Bot, recipe: Recipe): void {
    const known = letdowns.get(bot) ?? new Map<string, number>();
    known.set(recipe.name, World.currentTick + 2000);
    letdowns.set(bot, known);
}

const isLetdown = (bot: Bot, recipe: Recipe) => (letdowns.get(bot)?.get(recipe.name) ?? 0) > World.currentTick;

interface Option {
    recipe: Recipe;
    runs: number;
    score: number;
}

/** Nobody carries their things into the wilderness just to make something. */
const isRisky = (recipe: Recipe) => recipe.station?.spots.every(spot => spot.wilderness > 0) ?? false;

/** Everything a bot can make right now, most sensible first. */
function options(bot: Bot, craft: Craft): Option[] {
    const found: Option[] = [];
    for (const recipe of craft.recipes(bot)) {
        if (!isAble(bot, craft, recipe) || isLetdown(bot, recipe) || isRisky(recipe)) {
            continue;
        }
        const runs = possibleRuns(bot, craft, recipe);
        if (runs > 0) {
            found.push({ recipe, runs, score: scoreOf(bot, recipe) * (runsOwned(bot, recipe) > 0 ? 1 : 0.7) });
        }
    }
    return found.sort((a, b) => b.score - a.score);
}

/** Time it takes to get a load of materials and be back. */
function overhead(recipe: Recipe): number {
    const distances = recipe.station?.spots.map(spot => spot.bankDistance || 200) ?? [];
    return distances.length > 0 ? 20 + Math.min(...distances) * 1.3 : 12;
}

/** Experience per tick, with money counted in as well. A pile of coins makes up for slow experience. */
function scoreOf(bot: Bot, recipe: Recipe): number {
    const { greedy } = bot.persona;
    const chance = recipe.chance ?? 1;
    const profit = worth(objId(recipe.product), yieldOf(recipe)) * chance - Object.entries(recipe.needs).reduce((total, [item, count]) => total + worth(objId(item)) * count, 0);
    const runs = runsPerTrip(bot, recipe);
    const rate = runs / (runs * recipe.pace + overhead(recipe));
    const xp = recipe.xp * chance * rate;
    // between equals people go for the one they had to work for the longest
    return Math.max(xp * 0.2, xp + (profit / 40) * rate * (0.3 + greedy)) + recipe.level / 1000;
}

/** Why something can not be made, in words. Null when it can. */
function problemWith(bot: Bot, craft: Craft, recipe: Recipe): string | null {
    const skill = PlayerStatNameMap.get(craft.skill)!.toLowerCase();
    if (!isAvailable(craft, recipe)) {
        return `${recipe.name} are only for members`;
    }
    const obstacle = recipe.obstacle?.(bot);
    if (obstacle) {
        return obstacle;
    }
    const level = levelOf(bot, craft);
    if (recipe.level > level) {
        return `you need level ${recipe.level} ${skill} for ${recipe.name} and have ${level}`;
    }
    const tool = recipe.tools?.find(tool => !canGetTool(bot, tool));
    if (tool) {
        return shopPrice(bot, tool) === Infinity ? `you need a ${lower(tool)} for ${recipe.name}, which no shop sells` : `you have no ${lower(tool)} and not enough coins to buy one`;
    }
    if (possibleRuns(bot, craft, recipe) === 0) {
        // all unfinished potions are called "unfinished potion"
        const label = (item: string) => makersOf(craft.recipes(bot), item)[0]?.name ?? lower(item);
        const missing = Object.entries(recipe.needs).filter(([item, count]) => owned(bot, item) < count);
        return `you do not have the materials for ${recipe.name}: ${missing.map(([item, count]) => `it takes ${Math.ceil(count)} ${label(item)} and you have ${owned(bot, item)}`).join(', ')}`;
    }
    return null;
}

// ---- hands on

/** Waits while things are being made: until that is done, we ran out, gained a level, or something came up. */
export function* watch(bot: Bot, task: Task, runs: number = task.runs): Flow<void> {
    const { recipe } = task;
    const start = materials(bot, recipe);
    const perRun = materialsPerRun(recipe);
    let before = start;
    let changedAt = World.currentTick;
    yield* until(
        () => {
            const now = materials(bot, recipe);
            if (now !== before) {
                before = now;
                changedAt = World.currentTick;
            }
            return !task.going() || start - now >= runs * perRun || runsInHand(bot, recipe) === 0 || World.currentTick - changedAt > recipe.pace * 2 + 4;
        },
        runs * recipe.pace + 60
    );
}

/** Uses the furnace, wheel or whatever there is here, or an item on it, and waits for something to come up. */
export function* useStation(bot: Bot, task: Task, how: { option?: string | number; item?: string }, opened: () => unknown): Flow<boolean> {
    const { hands, eyes, pack } = bot;
    const { station } = task.recipe;
    if (opened()) {
        return true;
    }
    if (!station || !task.spot || !(yield* hands.free())) {
        return false;
    }
    const types = new Set(station.locs.map(locId));
    const thing = eyes.loc(types, task.spot.radius + 6, task.spot);
    if (!thing || !(how.item ? hands.useItemOnLoc(pack.slot(how.item), thing) : hands.useLoc(thing, how.option!))) {
        yield* rest(2);
        return false;
    }
    yield* until(opened, 14);
    return !!opened();
}

/** Buttons for making a number of things at once. Not every menu has all of them. */
export interface Buttons {
    one: string;
    five: string;
    ten?: string;
    /** Asks for a number. */
    any?: string;
}

/** Clicks the button that comes closest to what we need. Returns how many it will make at most. */
export function* pressAmount(bot: Bot, task: Task, buttons: Buttons): Flow<number> {
    const { hands } = bot;
    const { runs, exact } = task;
    // looking for the right button
    yield* rest(bot.between(1, 2));

    if (buttons.any && runs !== 1 && runs !== 5 && !(runs === 10 && buttons.ten)) {
        if (!hands.press(buttons.any)) {
            return 0;
        }
        yield* until(() => hands.canCount, 4);
        yield* rest(bot.between(1, 2));
        return hands.enterAmount(runs) ? runs : 0;
    }
    // asking for more than there is does no harm, but costs fewer clicks
    const amount = closestAmount(runs, exact, !!buttons.ten);
    return hands.press(amount === 1 ? buttons.one : amount === 5 ? buttons.five : buttons.ten!) ? amount : 0;
}

/** One, five or, when there is such a button and it is not too much of a commitment, ten. */
export function closestAmount(runs: number, exact: boolean, ten: boolean = false): number {
    const amounts = ten ? [1, 5, 10] : [1, 5];
    return (exact ? null : amounts.find(amount => amount >= runs)) ?? amounts.findLast(amount => amount <= runs) ?? 1;
}

const MENUS = ['skill_multi2', 'skill_multi3', 'skill_multi4'];
const menuOf = (bot: Bot) => MENUS.find(name => bot.hands.isOpen(name));

/** Picks something from "What would you like to make?" once that comes up, and waits until it has been made. */
export function* chooseFromMenu(bot: Bot, task: Task, letter: string): Flow<void> {
    yield* until(() => menuOf(bot), 6);
    const menu = menuOf(bot);
    if (!menu) {
        return;
    }
    const button = (amount: string) => `${menu}:make${amount}_${letter}`;
    const amount = yield* pressAmount(bot, task, { one: button('1'), five: button('5'), ten: button('10'), any: button('x') });
    if (amount > 0) {
        yield* watch(bot, task, amount);
    }
}

/** Opens the menu of a tool ("needle on leather", "knife on logs") and picks something. */
export function withMenu(tool: string, material: string, letter: string): Recipe['make'] {
    return function* (bot, task) {
        const { hands, pack } = bot;
        if ((yield* hands.free()) && hands.combine(pack.slot(tool), pack.slot(material))) {
            yield* chooseFromMenu(bot, task, letter);
        }
    };
}

/** Uses one thing on another, again and again, for things that have no menu. */
export function byHand(from: string, onto: string): Recipe['make'] {
    return handy(bot => bot.hands.combine(bot.pack.slot(from), bot.pack.slot(onto)));
}

/** Repeats a click in the inventory until the materials are gone. */
export function handy(click: (bot: Bot) => boolean): Recipe['make'] {
    return function* (bot, task) {
        const { recipe } = task;
        const start = materials(bot, recipe);
        const perRun = materialsPerRun(recipe);
        while (task.going() && runsInHand(bot, recipe) > 0 && start - materials(bot, recipe) < task.runs * perRun) {
            const before = materials(bot, recipe);
            if (!(yield* bot.hands.free()) || !click(bot)) {
                return;
            }
            const wake = yield* until(() => materials(bot, recipe) !== before, 3);
            if (wake !== 'ready') {
                return;
            }
            // nobody clicks at the same pace for long
            if (bot.chance(0.45)) {
                yield* rest(bot.chance(0.15) ? bot.between(2, 5) : 1);
            }
        }
    };
}

/** Finds an item among the columns of an interface, and the slot that it is in. */
export function findOnScreen(bot: Bot, columns: readonly string[], match: (obj: number, slot: number) => unknown): { com: number; slot: number } | null {
    for (const column of columns) {
        const com = comId(column);
        const listener = bot.player.invListeners.find(listener => listener.com === com);
        const slot = bot.player.getInventoryFromListener(listener)?.items.findIndex((item, index) => item && match(item.id, index)) ?? -1;
        if (slot !== -1) {
            return { com, slot };
        }
    }
    return null;
}

// ---- the whole process

/** What everybody is doing exactly, to be able to tell people. */
const status: WeakMap<Bot, string> = new WeakMap();

const isThere = (bot: Bot, spot: Spot) => bot.eyes.at(spot, spot.radius + 3);

function chooseStation(bot: Bot, station: Station, place: Order['place']): Spot | null {
    const spots = placesFor({ place }, station.spots);
    if (spots.length === 1) {
        return spots[0];
    }
    // a long walk to the bank, every time again, is only for those who insist
    const weight = (spot: Spot) => (place ? 1 : spot.wilderness > 0 ? 0 : 40 / (40 + spot.bankDistance));
    // there is plenty of room around a furnace, it only gets silly when nobody can see it anymore
    return chooseSpot(bot, spots, { weight, capacity: () => (place ? Infinity : 10) });
}

function bankFor(bot: Bot, spot: Spot | null, place: Order['place']): Bank | null {
    if (!spot) {
        return place ? nearestBank(bot, place) : nearestBank(bot);
    }
    const bank = bankOf(bot, spot);
    return bank && canUseBank(bot, bank) ? bank : nearestBank(bot, spot);
}

/** Goes out and buys something, with money from the bank. */
function* buy(bot: Bot, session: Session, item: string, amount: number): Flow<boolean> {
    const { pack } = bot;
    const shop = shopSelling(bot, item);
    if (!shop) {
        return false;
    }
    status.set(bot, `buying ${lower(item)}`);
    const wealth = owned(bot, 'coins');
    const wanted = isStackable(item) ? Math.max(amount, bot.between(60, 150)) : Math.min(amount, POCKETS - 1);
    // prices go up as the shelves empty
    const price = priceAt(bot, shop, item);
    const purse = Math.min(Math.max(wealth / 2, price * 1.5), wealth, price * wanted * 1.6 + 10);
    if (pack.coins < Math.floor(purse) || pack.free < Math.min(5, wanted)) {
        const bank = nearestBank(bot);
        if (!bank || !(yield* travel(bot, session, bank, 5)) || !(yield* restock(bot, [{ item: 'coins', amount: Math.floor(purse) }], bank))) {
            return false;
        }
    }
    if (!session.going || !(yield* travel(bot, session, shop, 4))) {
        return false;
    }
    return (yield* goBuy(bot, item, wanted)) > 0;
}

/** Gets hold of an ingredient that has run out: by making it out of something else, or from a shop. */
function* obtain(bot: Bot, session: Session, craft: Craft, item: string, amount: number): Flow<boolean> {
    const maker = makersOf(craft.recipes(bot), item)
        .filter(recipe => isAble(bot, craft, recipe))
        .map(recipe => ({ recipe, runs: possibleRuns(bot, craft, recipe, 1), ready: runsOwned(bot, recipe) > 0 }))
        .filter(({ runs }) => runs > 0)
        .sort((a, b) => Number(b.ready) - Number(a.ready))[0];
    if (maker && (maker.ready || affordable(bot, item) === 0)) {
        const load = runsPerTrip(bot, maker.recipe) * yieldOf(maker.recipe);
        return (yield* produce(bot, session, craft, maker.recipe, Math.min(load, amount))).made > 0;
    }
    return affordable(bot, item) > 0 && (yield* buy(bot, session, item, amount));
}

interface Result {
    made: number;
    spot: Spot | null;
    /** Why it ended early, as something that happened to us. */
    problem?: string;
}

/** Makes something until there is enough of it or something runs out. Leaves the last load in the inventory. */
function* produce(bot: Bot, session: Session, craft: Craft, recipe: Recipe, amount: number, place?: Order['place']): Flow<Result> {
    const spot = recipe.station ? chooseStation(bot, recipe.station, place) : null;
    if (recipe.station && !spot) {
        return { made: 0, spot, problem: `there is no good place for ${recipe.verbs[0]} ${recipe.name}${place ? ` near ${place.name}` : ''} that you can get to` };
    }
    const bank = spot && bankFor(bot, spot, place);
    const trip = spot && bank ? journey(bot, spot, bank) : null;
    if (spot && !trip && !recipe.bans) {
        return { made: 0, spot, problem: `you have no way to get to ${spot.name}, not even with everything in your bank` };
    }
    const fare = trip?.fare ?? NOTHING;
    if (spot) {
        Crowd.join(spot.id, bot.player.username);
    }

    const before = owned(bot, recipe.product);
    const made = () => Math.max(0, owned(bot, recipe.product) - before);
    const runsLeft = () => Math.ceil((amount - made()) / yieldOf(recipe));
    let setbacks = 0;
    let stocked = false;

    while (session.going && made() < amount) {
        if (setbacks >= PATIENCE) {
            return { made: made(), spot, problem: `you tried ${recipe.verbs[0]} ${recipe.name}, but it did not work` };
        }

        const inHand = runsInHand(bot, recipe);
        const total = possibleRuns(bot, craft, recipe);
        // a couple more than needed when it does not always work out
        const load = Math.min(runsPerTrip(bot, recipe, fare), Math.ceil(runsLeft() / (recipe.chance ?? 1)), total);
        if (inHand === 0 || (!stocked && inHand < load / 2)) {
            if (total === 0) {
                break;
            }
            stocked = true;
            setbacks = (yield* stockUp(bot, session, craft, recipe, load, fare, bank ?? bankFor(bot, null, place), !spot)) ? 0 : setbacks + 2;
            continue;
        }

        status.set(bot, `${recipe.verbs[0]} ${recipe.name}${spot ? ` at ${spot.name}` : ''}`);
        if (spot && (!isThere(bot, spot) || (setbacks % 3 === 2 && !bot.eyes.at(spot, 1)))) {
            if (!(yield* travel(bot, session, spot, setbacks > 0 ? 1 : Math.min(2, spot.radius)))) {
                setbacks += 2;
            }
            continue;
        }

        const materialsBefore = materials(bot, recipe);
        const runs = Math.min(inHand, runsLeft());
        yield* recipe.make(bot, { recipe, spot, runs, exact: runs < inHand, going: () => session.going });
        // some things can not be stopped halfway
        yield* bot.hands.free(60);
        stocked = true;
        setbacks = materials(bot, recipe) < materialsBefore ? 0 : setbacks + 1;
        // it takes a moment to see that it is done, more so when we are not paying attention
        yield* rest(1 + Math.floor(bot.random() * (1 + 5 * bot.attention.absorption)));
    }
    return { made: made(), spot };
}

/** Gets everything for the next load. What we do not have is made or bought first, one thing at a time. */
function* stockUp(bot: Bot, session: Session, craft: Craft, recipe: Recipe, load: number, fare: Fare, bank: Bank | null, isStaying: boolean): Flow<boolean> {
    const { pack, player } = bot;
    const needs = Object.entries(recipe.needs);
    const tool = recipe.tools?.find(tool => !pack.wears(tool) && owned(bot, tool) === 0);
    if (tool) {
        return yield* buy(bot, session, tool, 1);
    }
    const direct = runsOwned(bot, recipe);
    if (direct < load / 2) {
        const [item, count] = needs.find(([item, count]) => owned(bot, item) < (count * load) / 2) ?? needs[0];
        return yield* obtain(bot, session, craft, item, Math.ceil(load * count) - owned(bot, item));
    }

    status.set(bot, `getting ${needs.map(([item]) => lower(item)).join(' and ')} from the bank for ${recipe.verbs[0]} ${recipe.name}`);
    if (!bank || !(yield* travel(bot, session, bank, 5)) || !session.going) {
        return false;
    }
    if (isStaying) {
        Crowd.join(`bank_${bank.id}`, player.username);
    }
    const banned = recipe.bans ? [...pack.worn.items.keys()].filter(slot => pack.wornAt(slot) && recipe.bans!(pack.wornAt(slot)!)) : [];
    if (banned.length > 0) {
        yield* bankLoot(bot, [], bank);
        for (const slot of banned) {
            yield* undress(bot, slot);
        }
    }
    yield* restock(bot, loadsFor(bot, recipe, Math.min(direct, load), fare), bank);
    if (isStaying && bot.chance(0.4)) {
        // make room for the next customer
        bot.hands.walk(player.x + bot.between(-3, 3), player.z + bot.between(-3, 3));
        yield* until(() => !player.hasWaypoints(), 5);
    }
    return runsInHand(bot, recipe) > 0;
}

/** What to take out of the bank, including what it takes to get to where we need to be. */
function loadsFor(bot: Bot, recipe: Recipe, runs: number, fare: Fare): Load[] {
    const amounts: Map<string, number> = new Map();
    for (const tool of recipe.tools ?? []) {
        if (!bot.pack.wears(tool)) {
            amounts.set(tool, 1);
        }
    }
    for (const [item, count] of Object.entries(recipe.needs)) {
        amounts.set(item, Math.ceil(runs * count) + (count < 1 ? 1 : 0));
    }
    for (const [item, amount] of fare) {
        amounts.set(item, item === 'coins' ? (amounts.get(item) ?? 0) + amount : Math.max(amounts.get(item) ?? 0, amount));
    }
    return [...amounts].map(([item, amount]) => ({ item, amount: Math.min(amount, owned(bot, item)) }));
}

/** The way people write things down differs, "Bow String" and "bowstrings" are the same. */
const squash = (text: string) =>
    text
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .replace(/ves$/, 'fe')
        .replace(/ies$/, 'y')
        .replace(/s$/, '');

/** Finds out what somebody wants us to make. The first ones are what we would rather do. */
function understand(recipes: readonly Recipe[], wanted: string): Recipe | null {
    const plain = squash(wanted);
    const words = wanted.trim().split(/\s+/);
    const names = [(recipe: Recipe) => recipe.name, (recipe: Recipe) => lower(recipe.product), (recipe: Recipe) => recipe.product];
    const exact = names.map(nameOf => recipes.find(recipe => squash(nameOf(recipe)) === plain)).find(recipe => recipe);
    if (exact || !plain) {
        return exact ?? null;
    }

    const found = findTarget(recipes, recipe => recipe.name, wanted);
    if (found) {
        // "prayer pots" says enough, but a "bronze pickaxe" is not just anything made of bronze
        const isAbout = (recipe: Recipe, word: string) => findTarget([recipe], candidate => candidate.name, word) !== null;
        const known = words.filter(word => recipes.some(recipe => isAbout(recipe, word)));
        const candidates = new Set(recipes.filter(recipe => known.every(word => isAbout(recipe, word))).map(recipe => recipe.name));
        if (known.length === words.length || candidates.size <= 3) {
            return found;
        }
    }

    // "flax" and "yew logs" say what to use instead of what to make, "bows" and "arrow heads" can be of any kind
    const isPart = (recipe: Recipe) => (words.length > 1 ? squash(recipe.name).includes(plain) : recipe.name.split(' ').some(word => squash(word).startsWith(plain) || squash(word).endsWith(plain)));
    return recipes.find(recipe => Object.keys(recipe.needs).some(item => squash(lower(item)) === plain)) ?? recipes.find(isPart) ?? null;
}

/** What somebody asked for, or something sensible. A string explains what is wrong with it. */
function choose(bot: Bot, craft: Craft, target?: string): Recipe | string {
    const ready = options(bot, craft);
    if (!target) {
        // mostly the best, but not always
        const favourite = ready.slice(0, 4).reduce<{ recipe: Recipe; score: number } | null>((best, { recipe, score }) => {
            const taste = score * (0.4 + bot.random());
            return !best || taste > best.score ? { recipe, score: taste } : best;
        }, null);
        return favourite?.recipe ?? 'you do not have the materials for anything';
    }

    const wish = understand([...ready.map(option => option.recipe), ...craft.recipes(bot)], target);
    if (!wish) {
        const ideas = ready.slice(0, 5).map(option => option.recipe.name);
        return `you do not know how to make ${target}${ideas.length > 0 ? `, but you could make ${ideas.join(', ')}` : ''}`;
    }
    const problem = problemWith(bot, craft, wish);
    // unstrung bows are the next best thing for somebody without strings
    return problem ? (ready.find(({ recipe }) => recipe.name.includes(wish.name))?.recipe ?? problem) : wish;
}

/** What to say when it is over. */
function summary(recipe: Recipe, { made, spot, problem }: Result, ranOut: boolean): string {
    const name = made === 1 ? lower(recipe.product) : recipe.name;
    return `you ${recipe.verbs[1]} ${made} ${name}${spot ? ` at ${spot.name}` : ''}${problem ? ', until it would not work anymore' : ranOut ? ' and have nothing left for more' : ''}`;
}

/** Turns a list of recipes into something to spend an evening on. */
export function production(craft: Craft): Activity {
    return {
        name: craft.name,
        tags: craft.tags,
        skill: craft.skill,

        targets: bot => options(bot, craft).map(option => option.recipe.name),
        appeal(bot) {
            const work = options(bot, craft).map(({ recipe, runs }) => runs * recipe.pace + Math.ceil(runs / runsPerTrip(bot, recipe)) * overhead(recipe));
            // going to the bank for three logs is not much of an evening
            return work.length > 0 ? Math.min(1.1, 0.15 + Math.max(...work) / 600) : 0;
        },
        describe: bot => status.get(bot) ?? `getting ready for some ${craft.name}`,

        *run(bot, session) {
            const { order } = session;
            status.delete(bot);
            const recipe = choose(bot, craft, order.target);
            if (typeof recipe === 'string') {
                return session.fail(recipe);
            }

            const amount = order.amount ?? Infinity;
            const result = yield* produce(bot, session, craft, recipe, amount, order.place);
            const { made, spot, problem } = result;
            if (bot.player.modalMain !== -1 || bot.player.modalChat !== -1) {
                bot.hands.closeInterface();
            }
            const ranOut = session.going && made < amount;
            if (made > 0 && !calledAway(session)) {
                status.set(bot, `bringing ${recipe.name} to the bank`);
                yield* bankTrip(bot, session, [], bankFor(bot, spot, order.place));
            }
            status.delete(bot);
            if (made > 0) {
                session.enough(summary(recipe, result, ranOut));
            } else if (ranOut) {
                giveUpOn(bot, recipe);
                session.fail(problem ?? `you have nothing to make ${recipe.name} with`);
            }
        }
    };
}
