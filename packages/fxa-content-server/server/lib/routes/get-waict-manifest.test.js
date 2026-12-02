/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

'use strict';

const assert = require('node:assert');
const path = require('path');
const proxyquire = require('proxyquire');
const sinon = require('sinon');

const mockLogger = {
  warn: sinon.stub(),
  info: sinon.stub(),
  error: sinon.stub(),
};
const mockFs = { readFile: sinon.stub() };

const getWaictManifest = proxyquire('./get-waict-manifest', {
  fs: mockFs,
  // don't load the real logger, it pulls in the whole server config
  '../logging/log': Object.assign(() => mockLogger, { '@noCallThru': true }),
});

// change here if you change the location of waict manifest
const MANIFEST_FILE = path.join(
  __dirname,
  '../../../app/dist/waict-manifest.json'
);

function mockConfig() {
  const values = {
    static_directory: 'app/dist',
    static_resource_url: 'https://cdn.example.com',
    'waict.manifestPath': '/waict-manifest.json',
  };
  return { get: (key) => values[key] };
}

function mockRes() {
  const res = {};
  for (const name of ['status', 'end', 'type', 'send', 'setHeader']) {
    res[name] = sinon.stub().returns(res);
  }
  return res;
}

describe('get-waict-manifest route', () => {
  // The fake logger and fs are shared by the whole file, so reset them so a
  // test cannot pass by asserting against a call made by an earlier test.
  afterEach(() => {
    sinon.reset();
  });

  it('is a GET route served from the configured manifest path', () => {
    const route = getWaictManifest(mockConfig());
    assert.strictEqual(route.method, 'get');
    // change here if you change the location of waict manifest
    assert.strictEqual(route.path, '/waict-manifest.json');
  });

  it('serves the correct waict manifest', () => {
    const body = Buffer.from(
      '{"hashes":{"{{{ staticResourceUrl }}}/bundle/app.bundle.js":"47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="}}'
    );
    mockFs.readFile.callsFake((file, cb) => cb(null, body));

    const route = getWaictManifest(mockConfig());
    const res = mockRes();
    route.process({}, res);

    sinon.assert.calledWith(mockFs.readFile, MANIFEST_FILE, sinon.match.func);
    sinon.assert.calledWith(res.setHeader, 'Cache-Control', 'no-cache');
    sinon.assert.calledWith(res.type, 'application/waict-integrity-manifest');
    sinon.assert.calledWith(
      res.send,
      '{"hashes":{"https://cdn.example.com/bundle/app.bundle.js":"47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="}}'
    );
  });

  it('replaces every static resource URL placeholder', () => {
    const hash = '47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=';
    const body = Buffer.from(
      JSON.stringify({
        hashes: {
          '{{{ staticResourceUrl }}}/bundle/app.bundle.js': hash,
          '{{{ staticResourceUrl }}}/bundle/head.bundle.js': hash,
          'https://cdn.accounts.firefox.com/settings/prod/static/js/main.js':
            hash,
        },
      })
    );
    mockFs.readFile.callsFake((file, cb) => cb(null, body));

    const res = mockRes();
    getWaictManifest(mockConfig()).process({}, res);

    const served = res.send.firstCall.args[0];
    assert.ok(!served.includes('{{{'));
    assert.deepStrictEqual(Object.keys(JSON.parse(served).hashes), [
      'https://cdn.example.com/bundle/app.bundle.js',
      'https://cdn.example.com/bundle/head.bundle.js',
      'https://cdn.accounts.firefox.com/settings/prod/static/js/main.js',
    ]);
  });

  it('404s when the manifest is missing', () => {
    mockFs.readFile.callsFake((file, cb) => cb(new Error('ENOENT'), null));

    const route = getWaictManifest(mockConfig());
    const res = mockRes();
    route.process({}, res);

    sinon.assert.calledWith(res.status, 404);
    sinon.assert.called(res.end);
    sinon.assert.calledWith(mockLogger.warn, 'waict.manifest.missing', {
      path: MANIFEST_FILE,
    });
  });
});
