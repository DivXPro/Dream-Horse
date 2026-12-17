export { createRemoteScene } from './remote.js';
export type { RemoteScene, RemoteStatus, RemoteOptions } from './remote.js';
export { staticTargets, moveStaticTarget } from './staticMove.js';
export type { StaticPosition, StaticTarget } from './staticMove.js';
import type { RemoteScene } from './remote.js';
/** The trusted host supplies the same client as the position editor. No
 * transport credentials or implicit rebasing are exposed to the script. */
export declare function submitRemotePosition(client: RemoteScene, request: {
    uid: string;
    baseRevision: number;
    source: string;
}): Promise<void>;
