import { describe, expect, it } from 'vitest';
import { validateFile, type FileRules } from './files';

const rules: FileRules = { avatars: { maxBytes: 100, mimes: ['image/png'], extensions: ['.png'] } };

describe('validateFile', () => {
  it('accepts a file inside the rules', () => expect(validateFile(rules, 'avatars', { type: 'image/png', size: 50 })).toBeNull());
  it('refuses a wrong type, too big, empty and unknown category', () => {
    expect(validateFile(rules, 'avatars', { type: 'image/gif', size: 50 })).toBe('type');
    expect(validateFile(rules, 'avatars', { type: 'image/png', size: 101 })).toBe('size');
    expect(validateFile(rules, 'avatars', { type: 'image/png', size: 0 })).toBe('empty');
    expect(validateFile(rules, 'nope', { type: 'image/png', size: 1 })).toBe('unknownCategory');
  });
});
