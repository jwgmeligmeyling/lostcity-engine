import ScriptVarType from '#/cache/config/ScriptVarType.js';
import VarPlayerType from '#/cache/config/VarPlayerType.js';
import { ConfigCodec, ConfigLine, packStepError, parseBoolean, parseNumber } from '#tools/pack/config/Codec.js';

const PERSISTABLE = ['int', 'coord', 'boolean', 'obj', 'namedobj'];

// client=no: a varp the original game did not have. It is saved like any other, but left out of the client's files so that
// those stay the same as the original. Give it an id in varp.pack above all the varps the client does have.
function serverOnly(config: ConfigLine[]): boolean {
    return config.some(({ key, value }) => key === 'client' && value === false);
}

const codec: ConfigCodec = {
    type: 'varp',
    client: true,
    crc: 266133304,

    parse(key, value) {
        if (key === 'clientcode') {
            return parseNumber(value);
        } else if (key === 'protect' || key === 'transmit' || key === 'client') {
            return parseBoolean(value);
        } else if (key === 'scope') {
            if (value === 'perm') {
                return VarPlayerType.SCOPE_PERM;
            } else if (value === 'temp') {
                return VarPlayerType.SCOPE_TEMP;
            }
            return null;
        } else if (key === 'type') {
            return ScriptVarType.getTypeChar(value);
        }

        return undefined;
    },

    encode(name, config, _ctx, client, server) {
        let scope = VarPlayerType.SCOPE_TEMP;
        let type = ScriptVarType.INT;

        for (const { key, value } of config) {
            if (key === 'scope') {
                scope = value as number;
                server.p1(1);
                server.p1(scope);
            } else if (key === 'type') {
                type = value as number;
                server.p1(2);
                server.p1(type);
            } else if (key === 'protect') {
                if (value === false) {
                    server.p1(4);
                }
            } else if (key === 'clientcode') {
                client.p1(5);
                client.p2(value as number);
            } else if (key === 'transmit') {
                if (value === true) {
                    server.p1(6);
                }
            }
        }

        const typeName = ScriptVarType.getType(type);
        if (scope === VarPlayerType.SCOPE_PERM && !PERSISTABLE.includes(typeName)) {
            throw packStepError(name, `scope=perm varps cannot be type=${typeName}`);
        }

        if (serverOnly(config) && config.some(({ key, value }) => key === 'clientcode' || (key === 'transmit' && value === true))) {
            throw packStepError(name, 'client=no varps cannot have a clientcode or transmit=yes');
        }
    },

    serverOnly
};

export default codec;
