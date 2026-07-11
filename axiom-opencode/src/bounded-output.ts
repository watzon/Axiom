const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

export interface BoundedOutput {
  readonly append: (chunk: Buffer) => void;
  readonly byteLength: () => number;
  readonly truncated: () => boolean;
  readonly text: () => string;
}

export function createBoundedOutput(maxBytes = DEFAULT_MAX_BYTES): BoundedOutput {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError('maxBytes must be a non-negative safe integer');
  }

  let storage: Buffer | undefined;
  let retainedBytes = 0;
  let totalBytes = 0;

  return {
    append(chunk) {
      totalBytes += chunk.length;
      const remaining = maxBytes - retainedBytes;
      if (remaining <= 0) return;
      storage ??= Buffer.allocUnsafe(maxBytes);
      const copyBytes = Math.min(chunk.length, remaining);
      chunk.copy(storage, retainedBytes, 0, copyBytes);
      retainedBytes += copyBytes;
    },
    byteLength: () => totalBytes,
    truncated: () => totalBytes > retainedBytes,
    text() {
      const value = storage?.toString('utf8', 0, retainedBytes) ?? '';
      const omitted = totalBytes - retainedBytes;
      if (omitted === 0) return value;
      return `${value.trimEnd()}\n\n[Axiom output truncated: ${omitted} bytes omitted after the ${maxBytes}-byte limit.]\n`;
    },
  };
}
