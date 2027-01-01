import type Bot from '#/bots/Bot.js';
import { COMPANY, DESTINATION, isAboutGear, LEADING, LEAVE, OFFER, SHARE, STAY, TRADE, wishIn } from '#/bots/cortex/hints.js';
import { findPlayer } from '#/bots/cortex/people.js';
import { didNot, Input, Outcome } from '#/bots/cortex/Tool.js';
import { tools } from '#/bots/cortex/tools/index.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { quarryIn } from '#/bots/party/plan.js';
import { dealingWith, lastDealWith, shareOf } from '#/bots/skills/deals.js';
import { describeSpare, presentFor } from '#/bots/skills/kit.js';

/** Something to choose from. */
export interface Option {
    text: string;
    /** Nothing to do when we just carry on. */
    run?: (bot: Bot) => Outcome;
}

/** Something that one of us said, and when. */
export interface Line {
    mine: boolean;
    text: string;
    at: number;
}

const use = (name: string, input: Record<string, unknown>) => (bot: Bot) => tools.find(tool => tool.name === name)?.run(bot, new Input(input)) ?? didNot('');

/**
 * Small models are good at saying "sure, come with me" and bad at doing it. So when somebody asked for something, or
 * when we may have promised something, we ask what comes of it, as a list to choose from. That is a question which even
 * the smallest ones answer well. Null when there is nothing to decide.
 */
export function followUp(bot: Bot, name: string, lines: readonly Line[]): Option[] | null {
    const friend = findPlayer(bot, name, true);
    if (!friend) {
        return null;
    }
    const { party } = bot;
    const text = lines.map(line => line.text).join('\n');
    const options: Option[] = [];
    const isTogether = party.isMember(friend) && (party.isFollowing || party.isLeading);
    const heard = lines.filter(({ mine }) => !mine).map(line => line.text);

    // "on my way to the goblins" is only an answer when somebody asked us to come
    if ((heard.some(line => COMPANY.test(line)) || lines.some(({ mine, text }) => mine && OFFER.test(text))) && !isTogether) {
        const quarry = lines.map(line => quarryOf(line.text)).findLast(found => found !== null) ?? null;
        const plan = quarry ? `hunt ${quarry}` : '';
        options.push({ text: `go along with ${name} from now on, ${plan ? `to ${plan} together` : 'to help or to do something together'}`, run: use('team_up', { player: name, plan }) });
        if (LEADING.test(text)) {
            options.push({ text: `lead the way and let ${name} come along with you${plan ? `, to ${plan} together` : ''}`, run: use('team_up', { player: name, plan, leader: 'you' }) });
        }
    }
    if (bot.eyes.sees(friend)) {
        if (SHARE.test(text) && shareOf(bot, friend.username).length > 0) {
            options.push({ text: `give ${name} their share of the loot: ${Lexicon.writeGoods(shareOf(bot, friend.username))}`, run: use('give', { player: name, items: 'share' }) });
        }
        // "thx" after a present is not a reason for another one
        const isOpen = !dealingWith(bot) && lines.some(line => line.at > lastDealWith(bot, friend) && isAboutGear(line));
        const wish = heard.map(wishIn).findLast(found => found !== null) ?? null;
        const kit = isOpen ? presentFor(bot, friend, wish ?? 'gear') : [];
        if (kit.length > 0) {
            options.push({ text: `give ${name} what you do not need yourself: ${describeSpare(bot, kit)}`, run: use('give', { player: name, items: Lexicon.writeGoods(kit) }) });
        }
        // when they asked for a present, "trade me" is how you get one
        if (TRADE.test(text) && !(wish && kit.length > 0) && !dealingWith(bot)) {
            options.push({ text: `open a trade with ${name} and see what they put up`, run: use('trade', { player: name }) });
        }
    }
    const said = heard.at(-1)?.match(DESTINATION)?.[1];
    const place = said && !/^(?:me|you|the|do)$/i.test(said.trim()) ? Lexicon.findPlace(said) : null;
    if (place && !isTogether) {
        options.push({ text: `walk to ${place.value.name} and wait there`, run: use('go', { to: place.words }) });
    }
    // "wait here, il get it from the bank" is what we said ourselves
    if (heard.some(line => STAY.test(line)) && !dealingWith(bot)) {
        options.push({ text: 'stop and stay here', run: use('stop', {}) });
    }
    if (LEAVE.test(text) && isTogether) {
        options.push({ text: `stop going along with ${name}`, run: use('leave_team', {}) });
    }
    return options.length > 0 ? [{ text: 'just carry on with what you were doing' }, ...options] : null;
}

const quarryOf = (text: string): string | null => {
    const quarry = quarryIn(text.toLowerCase().replace(/[?!.]+$/, '')) ?? null;
    return quarry?.name ?? Lexicon.findMonster(text, true)?.words ?? null;
};

/** What to ask a model that has to choose from a list. */
export const asList = (question: string, options: readonly Option[]): string => `${question}\n${options.map(({ text }, i) => `${i + 1}. ${text}`).join('\n')}\nAnswer with only the number.`;

/** Which one it chose, if any. */
export function chosenFrom(answer: string, options: readonly Option[]): Option | null {
    const number = answer.match(/^\W*(?:option |number )?(\d{1,2})\b/i)?.[1] ?? answer.match(/\b(\d{1,2})\b/)?.[1];
    return options[Number(number) - 1] ?? null;
}
