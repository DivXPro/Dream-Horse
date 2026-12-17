import { type StaticPosition, type StaticTarget } from './staticMove.js';
export type RemoteStatus = {
    phase: 'ready' | 'saving' | 'offline' | 'conflict' | 'denied' | 'pending' | 'rejected' | 'disabled';
    revision: number;
    draft?: StaticTarget;
    targets: StaticTarget[];
};
type Snapshot = {
    state: unknown;
    revision: number;
};
export type RemoteOptions = {
    url: string;
    initial: Snapshot;
    isBusy(): boolean;
    apply(state: unknown): void;
    onChange(status: RemoteStatus): void;
    fetch?: typeof fetch;
    pollMs?: number;
};
export type RemoteScene = {
    refresh(): Promise<void>;
    move(uid: string, position: StaticPosition, baseRevision?: number): Promise<void>;
    retry(): Promise<void>;
    discard(): Promise<void>;
    close(): void;
    status(): RemoteStatus;
};
/** One editor instance, one visible baseline and at most one unconfirmed move. */
export declare function createRemoteScene(options: RemoteOptions): RemoteScene;
export {};
