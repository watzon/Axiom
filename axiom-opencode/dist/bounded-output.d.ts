export interface BoundedOutput {
    readonly append: (chunk: Buffer) => void;
    readonly byteLength: () => number;
    readonly truncated: () => boolean;
    readonly text: () => string;
}
export declare function createBoundedOutput(maxBytes?: number): BoundedOutput;
//# sourceMappingURL=bounded-output.d.ts.map