import { BANKS } from '#/bots/atlas/banks.js';
import Shops from '#/bots/atlas/shops.js';
import { Spot, SPOTS } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { didNot, learned, parameters, text, Tool } from '#/bots/cortex/Tool.js';
import { npcName } from '#/bots/ids.js';
import { foods } from '#/bots/Lore.js';
import { canWear } from '#/bots/lore/equipment.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { QUARRIES } from '#/bots/lore/monsters.js';
import { writePrice } from '#/bots/lore/prices.js';
import { findSpell, recipeOf, unlocksOf } from '#/bots/lore/recipes.js';
import { requirementOf } from '#/bots/lore/requirements.js';
import { canUseBank } from '#/bots/skills/bank.js';
import { ownedOf } from '#/bots/skills/deals.js';
import { goingPrice, shopName } from '#/bots/skills/market.js';
import { priceAt } from '#/bots/skills/shop.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import { getExpByLevel } from '#/engine/entity/Player.js';
import { NpcStat } from '#/engine/entity/NpcStat.js';
import { PlayerStat, PlayerStatNameMap } from '#/engine/entity/PlayerStat.js';

/** Longer than this is a page out of a guide book, not something you know. */
const LIMIT = 400;

const LEVELS = ['attack', 'defence', 'strength', 'ranged', 'magic'] as const;

const QUEST_NAMES: Record<string, string> = { dragon_slayer: 'Dragon Slayer', heroes: "Heroes' Quest", legends: "Legends' Quest", zanaris: 'Lost City', viking: 'The Fremennik Trials', regicide: 'Regicide' };

/** What it takes to put something on: "40 attack and 30 strength". Empty when anybody can. */
export function wearingTakes(type: ObjType): string {
    const needs = requirementOf(type.debugname ?? '');
    const levels = LEVELS.filter(name => needs[name] > 1).map(name => `${needs[name]} ${name}`);
    return [...levels, ...(needs.quest ? [`the quest ${QUEST_NAMES[needs.quest] ?? needs.quest}`] : [])].join(' and ');
}

/** Puts facts together until it gets too long. The most important ones come first. */
function compose(facts: (string | null)[]): string {
    let result = '';
    for (const fact of facts) {
        if (fact && result.length + fact.length < LIMIT) {
            result += `${result ? ' ' : ''}${fact}`;
        }
    }
    return result;
}

/** How far away something is, on foot when there is a way. */
function away(bot: Bot, place: Place): string {
    const steps = bot.legs.distanceTo(place);
    return steps === Infinity ? 'you can not get there on foot' : steps < 12 ? 'right here' : `${Math.round(steps / 10) * 10} steps from you`;
}

const straight = (bot: Bot, place: Place) => distance(bot.player, place);

function aboutItem(bot: Bot, id: number): string {
    const type = ObjType.get(id);
    const [low, high] = goingPrice(bot, id);
    const shop = Shops.selling(id)
        .filter(candidate => Shops.isOpenTo(bot, candidate) && (Shops.stock(candidate)?.getItemCount(id) ?? 0) > 0)
        .sort((a, b) => straight(bot, a) - straight(bot, b))
        .slice(0, 4)
        .find(candidate => bot.legs.canReach(candidate));
    const recipe = recipeOf(id);
    const heals = foods.get(id);
    const droppers = QUARRIES.filter(quarry => quarry.keep?.includes(type.debugname ?? '')).map(quarry => quarry.name);
    const owned = ownedOf(bot, id);
    const takes = wearingTakes(type);
    return compose([
        `${Lexicon.nameOf(id)}: players pay ${low === high ? writePrice(low) : `${writePrice(low)} to ${writePrice(high)}`}${type.stackable || type.certlink !== -1 ? ' each' : ''}.`,
        shop ? `${shopName(shop)} sells it for ${writePrice(priceAt(shop, id))}, ${away(bot, shop)}.` : 'You know no shop that has it.',
        type.wearpos === -1 ? null : takes ? `Wearing it takes ${takes}, ${canWear(bot.player, type) ? 'which you have' : 'so you can not wear it'}.` : 'Anybody can wear it.',
        heals ? `Heals ${heals}.` : null,
        recipe
            ? `To ${recipe.verb} it you need ${recipe.level} ${PlayerStatNameMap.get(recipe.skill)?.toLowerCase()}${recipe.from.length > 0 ? ` and ${Lexicon.writeGoods(recipe.from)}` : ''}${bot.player.baseLevels[recipe.skill] >= recipe.level ? ', which level you have.' : `, you have ${bot.player.baseLevels[recipe.skill]}.`}`
            : null,
        droppers.length > 0 ? `Dropped by ${droppers.slice(0, 3).join(', ')}.` : null,
        `You own ${owned > 0 ? owned : 'none'}.`
    ]);
}

function aboutMonster(bot: Bot, names: string[], words: string): string {
    const types = names.map(name => NpcType.getByName(name)).filter(type => type !== null && type !== undefined);
    const levels = types.map(type => type.vislevel).filter(level => level > 0);
    const [weakest, strongest] = [Math.min(...levels), Math.max(...levels)];
    const health = types.map(type => type.stats[NpcStat.HITPOINTS]);
    const quarry = QUARRIES.find(quarry => quarry.npcs.some(name => names.includes(name)));
    const looks = [...names, ...(quarry?.asleep ?? [])];
    const lairs = SPOTS.filter(spot => spot.kind === 'monster' && looks.some(name => name in spot.counts)).sort((a, b) => Number(b.famous) - Number(a.famous) || straight(bot, a) - straight(bot, b));
    const near = bot.eyes.npc(npc => names.includes(NpcType.get(npc.type).debugname ?? ''));
    const keep = quarry?.keep ?? [];
    const found = lairs.slice(0, 3).map(spot => `${spot.name} (${away(bot, spot)}${spot.wilderness > 0 ? `, level ${spot.wilderness} wilderness` : ''})`);
    return compose([
        `${types[0]?.name?.toLowerCase() ?? words}: ${weakest === strongest ? `level ${weakest}` : `level ${weakest} to ${strongest}`}, ${Math.min(...health) === Math.max(...health) ? health[0] : `${Math.min(...health)} to ${Math.max(...health)}`} hitpoints. You are level ${bot.player.combatLevel}.`,
        near ? 'There is one in sight.' : null,
        found.length > 0 ? `Found at ${found.join(', ')}.` : 'You do not know a good place to find it.',
        keep.length > 0 ? `People kill it for ${keep.map(name => Lexicon.nameOf(ObjType.getId(name))).join(' and ')}.` : null
    ]);
}

const WHAT: Partial<Record<Spot['kind'], string>> = { tree: 'trees', rock: 'mining', fish: 'fishing', range: 'a range', furnace: 'a furnace', anvil: 'anvils', spin: 'a spinning wheel', altar: 'an altar', agility: 'an agility course' };

function aboutPlace(bot: Bot, place: Place & { name: string }): string {
    const { player } = bot;
    const steps = bot.legs.distanceTo(place);
    const north = (place.z % 6400) - (player.z % 6400);
    const east = place.x - player.x;
    const heading = [Math.abs(north) * 2 > Math.abs(east) ? (north > 0 ? 'north' : 'south') : '', Math.abs(east) * 2 > Math.abs(north) ? (east > 0 ? 'east' : 'west') : ''].filter(part => part).join('-');
    const near = SPOTS.filter(spot => distance(spot, place) <= 50);
    const sights = [...new Set(near.map(spot => WHAT[spot.kind]).filter(what => what !== undefined))];
    const monsters = [...new Set(near.filter(spot => spot.kind === 'monster').map(spot => spot.name))];
    const bank = BANKS.filter(bank => canUseBank(bot, bank)).sort((a, b) => distance(a, place) - distance(b, place))[0];
    const shops = Shops.all.filter(shop => distance(shop, place) <= 45).map(shop => (/^shop/i.test(npcName(shop.keepers[0])) ? (shop.general ? 'general store' : null) : npcName(shop.keepers[0])));
    const danger = near.reduce((worst, spot) => (distance(spot, place) <= 15 ? Math.max(worst, spot.wilderness) : worst), 0);
    const journey = steps < 15 ? 'you are there' : `about ${Math.round(steps / 10) * 10} steps to the ${heading}, about ${Math.max(1, Math.round((steps * 0.45) / 60))} min`;
    return compose([
        `${place.name}: ${steps === Infinity ? 'you know where it is, but there is no way there for you' : journey}.`,
        danger > 0 ? `It is in the wilderness, level ${danger}: other players can attack you there.` : null,
        bank ? (distance(bank, place) <= 20 ? 'It has a bank.' : `Nearest bank: ${bank.name}.`) : null,
        sights.length > 0 ? `Also there: ${sights.join(', ')}.` : null,
        monsters.length > 0 ? `Monsters: ${monsters.slice(0, 3).join(', ')}.` : null,
        shops.length > 0 ? `Shops: ${[...new Set(shops.filter(name => name !== null))].slice(0, 6).join(', ')}.` : null
    ]);
}

function aboutSkill(bot: Bot, skill: number): string {
    const { baseLevels, stats } = bot.player;
    const level = baseLevels[skill];
    const name = PlayerStatNameMap.get(skill)?.toLowerCase();
    const unlocks = unlocksOf(skill);
    const able = unlocks
        .filter(unlock => unlock.level <= level)
        .slice(-5)
        .reverse();
    const next = unlocks.filter(unlock => unlock.level > level).slice(0, 4);
    // the game counts in tenths
    const missing = Math.ceil((getExpByLevel(level + 1) - stats[skill]) / 10);
    return compose([
        `${name}: you have level ${level}${level < 99 ? ` and need ${missing} more experience for ${level + 1}` : ', the highest there is'}.`,
        able.length > 0 ? `Best you can do now: ${able.map(unlock => `${unlock.name} (${unlock.level})`).join(', ')}.` : null,
        next.length > 0 ? `Next: ${next.map(unlock => `${unlock.name} at ${unlock.level}`).join(', ')}.` : null
    ]);
}

function aboutSpell(bot: Bot, { name, level, runes }: NonNullable<ReturnType<typeof findSpell>>): string {
    const cost = runes.map(({ id, count }) => count * goingPrice(bot, id)[0]).reduce((total, price) => total + price, 0);
    return `${name}: a spell for level ${level} magic, you have ${bot.player.baseLevels[PlayerStat.MAGIC]}. It takes ${Lexicon.writeGoods(runes)}, about ${writePrice(cost)} coins worth of runes.`;
}

const lookUp: Tool = {
    name: 'look_up',
    description:
        'Recall the facts about one item, monster, place, skill or spell: what it costs, where to buy it, where it is and how far, what levels it takes, what you can do at your level. Use it before you answer a question that you are not sure about, instead of making something up.',
    parameters: parameters({ subject: text('One thing, for example "rune scimitar", "hill giants", "Draynor" or "smithing".') }, 'subject'),
    run(bot, input) {
        const subject = input.text('subject');
        if (!subject) {
            return didNot('you wanted to know something, but did not say what');
        }
        const words = subject.toLowerCase().trim();
        const skill = Lexicon.findSkill(words);
        const spell = findSpell(words);
        const item = Lexicon.findItem(words);
        const monster = Lexicon.findMonster(words);
        const place = Lexicon.findPlace(words);

        // whatever explains most of what was asked: "Varrock guards" are guards, "goblin village" is a village
        const size = (match: { words: string } | null) => (match ? match.words.split(' ').length : 0);
        if (skill !== null && words.split(/\s+/).length <= 2 && size(item) < 2 && size(place) < 2) {
            return learned(aboutSkill(bot, skill));
        }
        if (spell && size(item) < 2) {
            return learned(aboutSpell(bot, spell));
        }
        const best = Math.max(size(item), size(monster), size(place));
        if (best === 0) {
            return didNot(`you know nothing about "${subject}". It may not exist, or be called something else`);
        }
        if (size(item) === best) {
            return learned(aboutItem(bot, item!.value));
        }
        return learned(size(monster) === best ? aboutMonster(bot, monster!.value, monster!.words) : aboutPlace(bot, place!.value));
    }
};

export default [lookUp];
