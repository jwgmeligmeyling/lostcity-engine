import { Place } from '#/bots/body/Eyes.js';

export interface Town {
    name: string;
    /** Where people stand around: squares, banks, fountains. */
    hangouts: Place[];
    /** Whether only members can get there. */
    members?: boolean;
}

const at = (x: number, z: number, level: number = 0): Place => ({ x, z, level });

export const TOWNS: Record<string, Town> = {
    lumbridge: { name: 'Lumbridge', hangouts: [at(3222, 3219), at(3235, 3220), at(3212, 3226)] },
    varrock: { name: 'Varrock', hangouts: [at(3212, 3424), at(3185, 3436), at(3253, 3420), at(3213, 3447)] },
    falador: { name: 'Falador', hangouts: [at(2965, 3380), at(2946, 3370), at(3012, 3355)] },
    edgeville: { name: 'Edgeville', hangouts: [at(3094, 3493), at(3087, 3502)] },
    draynor: { name: 'Draynor', hangouts: [at(3093, 3244), at(3080, 3250)] },
    'al kharid': { name: 'Al Kharid', hangouts: [at(3269, 3167), at(3293, 3180)] },
    seers: { name: 'Seers', hangouts: [at(2725, 3492), at(2725, 3480)], members: true },
    catherby: { name: 'Catherby', hangouts: [at(2809, 3440), at(2812, 3435)], members: true },
    ardougne: { name: 'Ardougne', hangouts: [at(2662, 3305), at(2655, 3283), at(2616, 3333)], members: true }
};
