export type StaticPosition = [number, number, number];
export type StaticTarget = {
    uid: string;
    name?: string;
    position: StaticPosition;
};
export declare function namedStaticTargets(state: unknown): StaticTarget[];
export declare function staticTargets(state: unknown): StaticTarget[];
export declare function moveStaticTarget(state: unknown, uid: string, position: StaticPosition): unknown;
