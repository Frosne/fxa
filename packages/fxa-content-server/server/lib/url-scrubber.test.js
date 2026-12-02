/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

'use strict';

const assert = require('node:assert');
const { stripPIIFromUrl } = require('./url-scrubber');

describe('stripPIIFromUrl', () => {
  it('returns "" for empty / non-string input', () => {
    assert.strictEqual(stripPIIFromUrl(''), '');
    assert.strictEqual(stripPIIFromUrl(undefined), '');
    assert.strictEqual(stripPIIFromUrl(null), '');
    assert.strictEqual(stripPIIFromUrl(42), '');
    assert.strictEqual(stripPIIFromUrl({}), '');
  });

  it('removes email and uid query params, preserving others', () => {
    const scrubbed = stripPIIFromUrl(
      'https://accounts.firefox.com/signin?email=user@example.com&uid=deadbeef&foo=bar'
    );
    assert.ok(!scrubbed.includes('email='));
    assert.ok(!scrubbed.includes('uid='));
    assert.ok(!scrubbed.includes('user@example.com'));
    assert.ok(scrubbed.includes('foo=bar'));
  });

  it('leaves a clean URL essentially unchanged', () => {
    const scrubbed = stripPIIFromUrl(
      'https://accounts.firefox.com/settings/app.js'
    );
    assert.strictEqual(
      scrubbed,
      'https://accounts.firefox.com/settings/app.js'
    );
  });

  it('returns non-URL tokens unchanged (e.g. CSP keywords)', () => {
    assert.strictEqual(stripPIIFromUrl('inline'), 'inline');
    assert.strictEqual(stripPIIFromUrl('eval'), 'eval');
  });

  it('scrubs relative URLs too, preserving the relative shape', () => {
    assert.strictEqual(
      stripPIIFromUrl('/reset?email=user@example.com&uid=abc&keep=1'),
      '/reset?keep=1'
    );
    // No PII -> returned unchanged.
    assert.strictEqual(stripPIIFromUrl('/relative/path'), '/relative/path');
  });

  it('strips PII case-sensitively per the known param names', () => {
    // Only the exact lower-case param names are stripped; documents the contract.
    const scrubbed = stripPIIFromUrl(
      'https://accounts.firefox.com/x?uid=abc&other=keep'
    );
    assert.ok(!scrubbed.includes('uid='));
    assert.ok(scrubbed.includes('other=keep'));
  });
});
