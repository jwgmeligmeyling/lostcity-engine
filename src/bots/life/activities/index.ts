import { Activity } from '#/bots/life/Activity.js';
import agility from '#/bots/life/activities/agility.js';
import combat from '#/bots/life/activities/combat.js';
import cooking from '#/bots/life/activities/cooking.js';
import crafting from '#/bots/life/activities/crafting.js';
import firemaking from '#/bots/life/activities/firemaking.js';
import fishing from '#/bots/life/activities/fishing.js';
import fletching from '#/bots/life/activities/fletching.js';
import herblore from '#/bots/life/activities/herblore.js';
import magic from '#/bots/life/activities/magic.js';
import merchanting from '#/bots/life/activities/merchanting.js';
import mining from '#/bots/life/activities/mining.js';
import prayer from '#/bots/life/activities/prayer.js';
import pvp from '#/bots/life/activities/pvp.js';
import runecrafting from '#/bots/life/activities/runecrafting.js';
import shopping from '#/bots/life/activities/shopping.js';
import smithing from '#/bots/life/activities/smithing.js';
import thieving from '#/bots/life/activities/thieving.js';
import wander from '#/bots/life/activities/wander.js';
import woodcutting from '#/bots/life/activities/woodcutting.js';

/** Everything a bot can decide to do with its time. */
export const activities: Activity[] = [
    ...agility,
    ...combat,
    ...cooking,
    ...crafting,
    ...firemaking,
    ...fishing,
    ...fletching,
    ...herblore,
    ...magic,
    ...merchanting,
    ...mining,
    ...prayer,
    ...pvp,
    ...runecrafting,
    ...shopping,
    ...smithing,
    ...thieving,
    ...wander,
    ...woodcutting
];
