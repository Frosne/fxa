/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

'use strict';

const assert = require('node:assert');
const sinon = require('sinon');
const waict = require('./waict');
const { buildHeaderValue, REPORT_ENDPOINT_NAME } = waict;

function baseConfig(overrides = {}) {
  return {
    manifestPath: '/waict-manifest.json',
    mode: 'report',
    maxAge: 0, // disabled
    blockedDestinations: ['script'],
    reportUri: '/_/waict-violation',
    ...overrides,
  };
}

describe('waict buildHeaderValue', () => {
  it('interpolates every parameter from config', () => {
    const value = buildHeaderValue(
      baseConfig({
        maxAge: 3600,
        manifestPath: '/custom/manifest.json',
        blockedDestinations: ['script', 'style'],
      })
    );

    assert.ok(value.includes('max-age=3600'));
    assert.ok(value.includes('mode=report'));
    assert.ok(value.includes('blocked-destinations=(script style)'));
    assert.ok(value.includes(`endpoints=(${REPORT_ENDPOINT_NAME})`));
    // manifest is an sf-string and must be double-quoted.
    assert.ok(value.includes('manifest="/custom/manifest.json"'));
  });
});

describe('waict middleware', () => {
  // Build a minimal response object compatible with the `on-headers` module
  // used by html-middleware: it wraps res.writeHead and fires its listener
  // synchronously when writeHead is called. We drive that by setting the
  // content-type header, then calling writeHead to simulate response start.
  function mockRes() {
    const headers = {};
    return {
      setHeader: sinon.spy((name, val) => {
        headers[name.toLowerCase()] = val;
      }),
      getHeader: sinon.spy((name) => headers[name.toLowerCase()]),
      removeHeader: sinon.spy((name) => {
        delete headers[name.toLowerCase()];
      }),
      writeHead: sinon.spy(),
    };
  }

  it('sets the WAICT and Reporting-Endpoints headers on HTML responses', () => {
    const mw = waict(baseConfig());
    const res = mockRes();
    const next = sinon.spy();

    mw({}, res, next);
    sinon.assert.calledOnce(next);

    // Simulate an HTML document response.
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.writeHead(200);

    sinon.assert.calledWith(
      res.setHeader,
      'Integrity-Policy-WAICT-v1',
      sinon.match('mode=report')
    );
    sinon.assert.calledWith(
      res.setHeader,
      'Reporting-Endpoints',
      `${REPORT_ENDPOINT_NAME}="/_/waict-violation"`
    );
  });

  it('does not set WAICT headers on non-HTML responses', () => {
    const mw = waict(baseConfig());
    const res = mockRes();

    mw({}, res, sinon.spy());

    // A JSON/API response should be left untouched.
    res.setHeader('content-type', 'application/json');
    res.writeHead(200);

    sinon.assert.neverCalledWith(res.setHeader, 'Integrity-Policy-WAICT-v1');
  });
});
