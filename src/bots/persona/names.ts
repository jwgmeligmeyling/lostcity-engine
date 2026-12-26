import { between, chance, draw, pick } from '#/bots/persona/dice.js';
import WordEnc from '#/cache/wordenc/WordEnc.js';
import { toDisplayName, toSafeName } from '#/util/JString.js';

const words = (list: string): string[] => list.trim().split(/\s*,\s*/);

/** Names that would not have made anybody look twice. */
const KNOWN = words(`
    mithblade9, coalpit 4, oak whisper, grimwold5, mossfist, sir oakwin, xx grim xx, cheese pie 5, veltrik, ironhelm77, runeslash12, axe lord 44, darkvaro, lord tarrin, willow hack, yewcutter3, stone fist 2, goblin poker,
    cow tipper 9, lob catcher, harpoon dan, netfisher21, trout master, burnt lobby, fish n chip5, salmon guy, big bad bass, swordy 101, sharkbait32, anvil andy, hammerhand6, steel nail, bar smelter, coal dust 7, pickaxe pete,
    ore hunter 3, goldrock55, gem digger, tin man 404, rocky road 8, dwarf friend, essence run, air rune 12, lawgiver x, naturewalk, rune mage 31, fire bolt 9, wizard hob, robe man 2, zapper 123, mage ov mist, spell burn,
    dark ember 6, cinderfall, ashen knight, ravenclad, grave wind, bone digger4, skull basher, undead jim, zombie toast, ghost of ned, crypt walker, batwing 13, wolfpaw22, grey wolf 8, tigerstripe, bear hug 7, eagle eye 14,
    hawk feather, snakebite6, spider lad, rat catcher, chicken run2, chickn chasr, duck pond, mad cow 65, horse shoe 1, lil archer, long bow lad, arrowhead40, bow n arrow3, quickshot 8, hide ranger, green hood, bolt slinger,
    aimless 2, sniper tom 4, pker supreme, wildy ghost, edge fighter, rushdown 3, blade storm9, no mercy 77, swift death, crimson axe, blood raven2, war torn 5, battle cry 8, fury fist, slash n burn, double strik, max hitter 3,
    str monkey, tank boy 100, iron wall 4, shield up 2, full steel 1, addy warrior, plate man 9, helm crusher, brass knight, silver lance, golden kite6, sir rustalot, sir lagsalot, sir wobble, sir percibal, lord bucket,
    lord of ore, king turnip, king of coal, prince pike, duke of dirt, baron beef, captain cod, major lag 3, general ham, queen berry, lady ashwood, lady minnow, princess ivy, rosethorn 8, lilac moon, sunny daze 2, star gazer42,
    rainbow axe, icicle 77, frosty mug 4, storm rider7, thunderlad, lightnin leg, windwalker3, cloud hopper, river stone5, lakeside 12, mud puddle, swamp thingy, treehugger 9, maple leaf 3, acorn eater, mushroom 55, potato lord,
    cabbage man8, cabbage pult, onion knight, carrot top 2, banana joe 9, pineapple 11, apple thief, jam sandwich, toast man 7, hot kebab 3, kebab addict, pizza boy 12, cake thief 6, pie eater 21, cheese wheel, milk n cookz,
    tea n scones, beer belly 9, free beer 2, ale drinker, barrel boy, broken pick, lost axe hed, bank is full, no run left, afk again, brb dinner, lagging leg, i got lag 4, oops i died, where am i 3, follow bob, ask me l8r,
    not a gnome, gnomeball 7, gnome punter, troll foot 5, ogre toe, giant feet 9, hill climber, imp chaser, minor demon4, lesser evil3, dragon snack, drake 1234, dragonheart8, wyrmtail, griffin 42, xx blade xx, x frost x,
    x dark axe x, i axe i, i zap u 2, z rune z, xx bow xx, sleepy sam, x night x 4, sk8 n mine, gr8 axe 5, m1ner 49er, w8 4 me, l8 again 2, random guy32, some guy 902, just a guy 6, mr pickle, mr burnt pie, mrs lobster, dr herb 3,
    dr kebab, uncle bob 9, grandpa axe, big bro 303, one man army, quiet fisher, sleepy miner, grumpy smith, happy chef 4, dizzy archer, lazy cutter, speedy leg 8, slowpoke 14, karvik, dremmol, tolvane, brakkus 3, zorvan,
    halvethor, quillow, fendrith, osmaric, thrandel 9, yorvik 12, corvash, drystan 5, elvarick
`);

const THINGS = words(`
    axe, blade, bow, sword, shield, helm, hammer, arrow, rune, coal, ore, gold, silver, iron, steel, mith, addy, bronze, stone, rock, skull, claw, fang, lobster, lob, shark, trout, tuna, salmon, shrimp, cod, herring, log, oak, willow, maple, yew,
    cape, boot, glove, ring, gem, ruby, opal, robe, wand, scroll, potion, bucket, jug, pie, cake, bread, cheese, kebab, cabbage, onion, potato, banana, tomato, fire, flame, ice, frost, storm, thunder, shadow, night, moon, star, cloud, river
`);
const BEINGS = words(`
    wolf, bear, eagle, hawk, raven, tiger, lion, fox, badger, bull, cow, chicken, duck, rat, bat, spider, snake, frog, ram, goblin, dwarf, gnome, troll, ogre, giant, imp, demon, dragon, wyrm, ghost, zombie, skeleton, knight, warrior, wizard,
    archer, ranger, mage, monk, druid, paladin, pirate, bandit, thief, rogue, guard, squire, viking, ninja, samurai, hunter, jester, chef, smith, miner, baker, farmer, sailor
`);
const MOODS = words(`
    dark, mad, lazy, sleepy, angry, grumpy, happy, crazy, silent, quiet, lost, lone, swift, quick, slow, tiny, lil, big, mighty, epic, evil, holy, brave, bold, wild, rusty, dusty, muddy, frozen, burning, broken, golden, silver, crimson, scarlet, grey, green,
    blue, red, black, white, pale, bitter, sneaky, clumsy, hungry, greedy, lucky, wicked, savage, noble, ancient, old, super, ultra, mega
`);
const DOERS = words(`
    slasher, smasher, basher, crusher, cutter, chopper, digger, miner, fisher, catcher, eater, cooker, burner, runner, walker, rider, seeker, finder, keeper, maker, breaker, tamer, chaser, dancer, singer, dealer, trader, buyer, stealer, looter, lover, fan
`);
const BOYS = words('sir, lord, king, prince, duke, baron, count, mr, uncle, captain, master, brother');
const GIRLS = words('lady, queen, princess, miss, mrs, duchess, sister, aunt');
const TITLES = words('dr, major, general, chief, sergeant, professor, old, big, lil, great, the');
const FLOWERS = words('rose, lily, daisy, ivy, willow, violet, poppy, holly, amber, pearl, ruby, crystal, luna, misty, starlight, moonbeam, sunbeam, raindrop, snowflake, sparkle, butterfly, kitten, bunny, pixie, fairy, angel');
const PHRASES = words(`
    ate my axe, no food left, one more ore, just fishin, half asleep, need a nap, out of arrow, oops wrong 1, w8 for me, lost again, ask my cat, my cat plays, wrong turn, too much ore, i like pie, i like trees, i eat trees, bring food, got lobs,
    where is bob, almost 99, 1 more level, gone fishin, back in 5, hold my axe, need moar gp, broke again, still lvl 3, who took it, left my axe, bank plz, run away, dont hit me, i r warrior, me iz wizard, burnt again, forgot my hat, sry lag, look behind u
`);
const ONSETS = words('b, br, c, ch, cr, d, dr, el, f, fa, g, gr, gw, h, il, j, k, kr, l, m, mor, n, or, ph, qu, r, rh, s, sh, sk, sl, t, th, tr, ul, v, var, w, x, y, z, zan');
const CORES = words('a, ae, ai, ar, e, ea, el, en, i, ia, il, in, o, or, ol, u, ul, y');
const ENDINGS = words('ck, dor, dan, dren, fin, gar, goth, kar, kas, lan, lin, lor, mar, mir, mus, nak, nar, nis, ric, rin, ron, sar, th, tor, van, vek, vin, wen, wyn, x, zar, zor');

/** Never seen, not on purpose or by accident: staff, and things with a second meaning. */
const TABOO = /mod|jagex|admin|staff|owner|69|420|666|88|1337|nazi|hitl|rape|coon|jew|gay|homo|neg|nig|fag|slut|whor|tit|anal|porn|sex|cum|poon|dyk|kkk|paki|spic|gook|perv/;
const MALE = new Set([...BOYS, 'guy', 'boy', 'lad', 'grandpa', 'dan', 'pete', 'andy', 'bob', 'joe', 'jim', 'sam', 'tom', 'percibal', 'wizard', 'baron', 'bro', 'dad']);
const FEMALE = new Set([...GIRLS, ...FLOWERS.filter(name => !['willow', 'ruby', 'amber', 'crystal'].includes(name)), 'girl', 'gal', 'lass', 'grandma', 'lilac', 'sunny', 'rosethorn']);

/** Numbers people put behind a name that was taken. Nothing that looks like a year of birth. */
function digits(): string {
    const roll = Math.random();
    if (roll < 0.45) {
        return `${between(1, 9)}`;
    }
    if (roll < 0.85) {
        return `${between(10, 77)}`;
    }
    return pick(['99', '100', '101', '111', '123', '202', '222', '303', '321', '333', '404', '456', '500', '505', '555', '707', '747', '777', '789', '808', '900', '999']);
}

const PATTERNS: [share: number, make: () => string][] = [
    [22, () => `${chance(0.6) ? pick(MOODS) : pick(THINGS)}${chance(0.5) ? ' ' : ''}${pick(BEINGS)}${chance(0.6) ? `${chance(0.4) ? ' ' : ''}${digits()}` : ''}`],
    [16, () => `${pick(THINGS)}${chance(0.6) ? ' ' : ''}${pick(DOERS)}${chance(0.4) ? digits() : ''}`],
    [13, () => `${pick(THINGS)}${pick(['', ' '])}${pick(THINGS)}${digits()}`],
    [10, () => `${pick(chance(0.6) ? BOYS : TITLES)} ${pick(chance(0.5) ? THINGS : BEINGS)}${chance(0.35) ? ` ${digits()}` : ''}`],
    [9, () => `${pick(chance(0.45) ? GIRLS : MOODS)} ${pick(FLOWERS)}${chance(0.5) ? digits() : ''}`],
    [5, () => `${pick(FLOWERS)}${pick(['', ' '])}${chance(0.4) ? pick(FLOWERS) : ''}${digits()}`],
    [5, () => `${pick(BEINGS)} ${pick(['of', 'ov', 'n', 'vs'])} ${pick(THINGS)}`],
    [6, () => draw([(name: string) => `xx ${name} xx`, (name: string) => `x ${name} x`, (name: string) => `x${name}x`, (name: string) => `z ${name} z`, (name: string) => `i ${name} i`], () => 1)!(pick(chance(0.5) ? MOODS : BEINGS))],
    [5, () => pick(PHRASES)],
    [9, () => `${pick(ONSETS)}${pick(CORES)}${chance(0.4) ? pick(ONSETS) + pick(CORES) : ''}${pick(ENDINGS)}${chance(0.35) ? digits() : ''}`]
];

/** Whether somebody could have registered this. */
function isDecent(name: string): boolean {
    const username = toSafeName(name);
    return name.length >= 3 && name.length <= 12 && username === name.replaceAll(' ', '_') && !TABOO.test(name) && !/(.+) \1$/.test(name) && WordEnc.filter(name).toLowerCase() === name;
}

/** Comes up with a name nobody has yet. */
export function inventName(isFree: (username: string) => boolean): string {
    while (true) {
        const name = chance(0.3) ? pick(KNOWN) : draw(PATTERNS, ([share]) => share)![1]();
        if (isDecent(name) && isFree(toSafeName(name))) {
            return toDisplayName(name);
        }
    }
}

/** What a name says about who is behind it: 0 for a boy, 1 for a girl, null when it could be either. */
export function genderOf(name: string): number | null {
    const parts = name.toLowerCase().replace(/\d+/g, ' ').split(/\s+/);
    return parts.some(part => FEMALE.has(part)) ? 1 : parts.some(part => MALE.has(part)) ? 0 : null;
}
