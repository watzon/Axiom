import assert from 'node:assert/strict';
import test from 'node:test';

import { createBoundedOutput } from '../dist/bounded-output.js';

test('retains output up to the byte cap and reports omitted bytes', () => {
  const output = createBoundedOutput(5);
  output.append(Buffer.from('abc'));
  output.append(Buffer.from('defg'));
  output.append(Buffer.from('hij'));

  assert.equal(output.byteLength(), 10);
  assert.equal(output.truncated(), true);
  assert.match(output.text(), /^abcde\n\n\[Axiom output truncated: 5 bytes omitted/);
  assert.ok(Buffer.byteLength(output.text()) < 128);
});

test('returns exact output without a marker when under the cap', () => {
  const output = createBoundedOutput(16);
  output.append(Buffer.from('complete'));

  assert.equal(output.byteLength(), 8);
  assert.equal(output.truncated(), false);
  assert.equal(output.text(), 'complete');
});

test('bounds allocation count when output arrives as one-byte chunks', () => {
  const maxBytes = 4_096;
  const output = createBoundedOutput(maxBytes);
  const chunk = Buffer.from('x');
  for (let index = 0; index < maxBytes * 2; index++) output.append(chunk);

  assert.equal(output.byteLength(), maxBytes * 2);
  assert.equal(output.truncated(), true);
  assert.equal(output.text().slice(0, maxBytes), 'x'.repeat(maxBytes));
  assert.match(output.text(), new RegExp(`${maxBytes} bytes omitted`));
});

test('rejects invalid byte limits', () => {
  assert.throws(() => createBoundedOutput(-1), /non-negative safe integer/);
  assert.throws(() => createBoundedOutput(Number.POSITIVE_INFINITY), /non-negative safe integer/);
});
