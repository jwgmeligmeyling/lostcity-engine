/** The six pits of the duel arena, by their south-west corner. */
const PITS = [6, 25, 44].flatMap(z => [5, 36].map(x => ({ x: 3328 + x, z: 3200 + z })));

/** Whether a place is in one of the pits, where the fighting is done. Nobody loses anything but a stake there. */
export const isPit = ({ x, z }: { x: number; z: number }): boolean => PITS.some(pit => x >= pit.x && x <= pit.x + 24 && z >= pit.z && z <= pit.z + 14);

/** Whether people can challenge each other here. */
export const isArena = (place: { x: number; z: number; level: number }): boolean => place.level === 0 && place.x >= 3328 && place.x <= 3393 && place.z >= 3203 && place.z <= 3325 && !isPit(place);
