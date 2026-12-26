import ClientSocket from '#/server/ClientSocket.js';

/**
 * The "network connection" of an in-engine player: there isn't one.
 *
 * The engine treats every player that has a real client as connected, which is what we want: bots should be
 * subject to the same map updates, visibility, inventory transmits and logout rules as everyone else. This socket
 * simply swallows the bytes; what the client would have been told is delivered to the bot's senses instead
 * (see BotPlayer.writeInner).
 */
export default class BotClientSocket extends ClientSocket {
    override remoteAddress: string = '127.0.0.1';

    send(_src: Uint8Array): void {
        // no-op
    }

    override buffer(_data: Buffer): void {
        // no-op
    }

    override read(_dest: Uint8Array, _offset: number, _length: number): boolean {
        return false;
    }

    override get available(): number {
        return 0;
    }

    close(): void {
        // no-op
    }

    terminate(): void {
        // no-op
    }
}
