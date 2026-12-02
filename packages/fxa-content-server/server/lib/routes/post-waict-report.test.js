/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

'use strict';

const assert = require('node:assert');
const proxyquire = require('proxyquire');
const sinon = require('sinon');

const mockLogger = {
  info: sinon.stub(),
  warn: sinon.stub(),
  error: sinon.stub(),
};

const postWaictReport = proxyquire('./post-waict-report', {
  // don't load the real logger, it pulls in the whole server config
  '../logging/log': Object.assign(() => mockLogger, { '@noCallThru': true }),
});

function build(overrides = {}) {
  const route = postWaictReport({
    op: 'server.waict.violation',
    path: '/_/waict-violation',
    ...overrides,
  });
  return { route };
}

function mockReqRes(body, userAgent = 'Firefox') {
  const req = {
    body,
    get: sinon.spy((h) => (h === 'User-Agent' ? userAgent : undefined)),
  };
  const res = { json: sinon.spy() };
  return { req, res };
}

// A well-formed WAICT violation report body.
function violationReport(overrides = {}) {
  return {
    type: 'integrity-violation',
    body: {
      blockedURL: 'https://accounts.firefox.com/scripts/app.js',
      documentURL: 'https://accounts.firefox.com/signin',
      reason: 'missing_from_manifest',
      destination: 'script',
      ...overrides,
    },
  };
}

function loggedViolation() {
  return mockLogger.info
    .getCalls()
    .find((c) => c.args[0] === 'server.waict.violation').args[1];
}

describe('post-waict-report route', () => {
  // The fake logger is shared by the whole file, so reset it so a test
  // cannot pass by asserting against a call made by an earlier test.
  afterEach(() => {
    sinon.resetHistory();
  });

  it('is a POST route at the configured path', () => {
    const { route } = build();
    assert.strictEqual(route.method, 'post');
    assert.strictEqual(route.path, '/_/waict-violation');
  });

  it('acknowledges the request immediately with success', () => {
    const { route } = build();
    const { req, res } = mockReqRes([violationReport()]);
    route.process(req, res);
    sinon.assert.calledWith(res.json, { success: true });
  });

  it('logs a violation', () => {
    const { route } = build();
    const { req, res } = mockReqRes([violationReport()]);

    route.process(req, res);

    sinon.assert.calledWith(
      mockLogger.info,
      'server.waict.violation',
      sinon.match({
        agent: 'Firefox',
        type: 'integrity-violation',
        reason: 'missing_from_manifest',
        blocked: 'https://accounts.firefox.com/scripts/app.js',
        documentURL: 'https://accounts.firefox.com/signin',
        destination: 'script',
      })
    );
  });

  it('strips email and uid query params from logged URLs', () => {
    const { route } = build();
    const report = violationReport({
      documentURL:
        'https://accounts.firefox.com/signin?email=user@example.com&uid=deadbeef&foo=bar',
      blockedURL: 'https://accounts.firefox.com/scripts/app.js?uid=deadbeef',
    });
    const { req, res } = mockReqRes([report]);

    route.process(req, res);

    const logged = loggedViolation();
    assert.ok(!logged.documentURL.includes('user@example.com'));
    assert.ok(!logged.documentURL.includes('uid='));
    assert.ok(!logged.blocked.includes('uid='));
  });

  it('processes every report in a batch', () => {
    const { route } = build();
    const { req, res } = mockReqRes([
      violationReport({ reason: 'missing_from_manifest' }),
      violationReport({ reason: 'no_manifest_match' }),
    ]);

    route.process(req, res);

    sinon.assert.calledWith(
      mockLogger.info,
      'server.waict.violation',
      sinon.match({ reason: 'missing_from_manifest' })
    );
    sinon.assert.calledWith(
      mockLogger.info,
      'server.waict.violation',
      sinon.match({ reason: 'no_manifest_match' })
    );
  });

  it('handles a report with no URL fields without throwing', () => {
    const { route } = build();
    // A malformed/minimal report: no blockedURL, no documentURL.
    const { req, res } = mockReqRes([
      { type: 'integrity-violation', body: {} },
    ]);

    route.process(req, res);

    assert.strictEqual(loggedViolation().documentURL, '');
  });

  it('falls back to the top-level url', () => {
    const { route } = build();
    const { req, res } = mockReqRes([
      { type: 'integrity-violation', url: '/from-top-level', body: {} },
    ]);

    route.process(req, res);

    assert.strictEqual(loggedViolation().documentURL, '/from-top-level');
  });

  it('logs only integrity-violation reports from a mixed batch', () => {
    const { route } = build();
    const { req, res } = mockReqRes([
      { type: 'deprecation', body: {} },
      violationReport(),
    ]);

    route.process(req, res);

    sinon.assert.calledOnce(mockLogger.info);
    sinon.assert.calledWith(
      mockLogger.info,
      'server.waict.violation',
      sinon.match({ type: 'integrity-violation' })
    );
  });
});

describe('post-waict-report BODY_SCHEMA validation', () => {
  // Hand-copied from fxa-shared/express/routing.ts; if the celebrate options
  // there change, these tests keep passing while production behaviour differs.
  const OPTS = { stripUnknown: { arrays: false, objects: true } };

  function validate(body) {
    return postWaictReport.BODY_SCHEMA.validate(body, OPTS);
  }

  it('accepts an array of well-formed reports', () => {
    const { error } = validate([violationReport(), violationReport()]);
    assert.strictEqual(error, undefined);
  });

  it('rejects a single (non-array) report object', () => {
    const { error } = validate(violationReport());
    assert.ok(error);
  });

  it('rejects an array larger than the per-request cap', () => {
    const tooMany = Array.from(
      { length: postWaictReport.MAX_REPORTS_PER_REQUEST + 1 },
      () => violationReport()
    );
    const { error } = validate(tooMany);
    assert.ok(error);
  });

  it('strips unknown keys from a report body', () => {
    const report = violationReport();
    report.body.evil = 'x'.repeat(50);
    report.attacker = 'y'.repeat(50);
    const { value, error } = validate([report]);

    assert.strictEqual(error, undefined);
    assert.strictEqual(value[0].body.evil, undefined);
    assert.strictEqual(value[0].attacker, undefined);
    // Declared fields survive.
    assert.strictEqual(value[0].body.reason, 'missing_from_manifest');
  });

  it('rejects an over-long string field', () => {
    const report = violationReport({ reason: 'x'.repeat(11 * 1024) });
    const { error } = validate([report]);
    assert.ok(error);
  });
});
