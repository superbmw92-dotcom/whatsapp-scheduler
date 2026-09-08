// tests/wpp-bridge.test.js — unit tests for lib/wpp-bridge.js
//
// We test the pure logic functions in isolation. The WPP-touching functions
// (sendTextViaWpp / sendFileViaWpp) take a `wpp` arg so we inject a mock.
// This is the only viable way to unit-test code that drives WPP without
// running a real WA Web tab.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  isValidDataUrl,
  decodeDataUrlPayload,
  buildFileOptions,
  sendTextViaWpp,
  sendFileViaWpp,
  disableLinkPreviewFetch,
} = require('../lib/wpp-bridge.js');

// ----- isValidDataUrl --------------------------------------------------------

test('isValidDataUrl accepts a valid JPEG data URL', () => {
  const url = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD';
  assert.equal(isValidDataUrl(url), true);
});

test('isValidDataUrl accepts a valid PNG data URL with charset', () => {
  const url = 'data:image/png;charset=utf-8;base64,iVBORw0KGgoAAAANSUhEUgAA';
  assert.equal(isValidDataUrl(url), true);
});

test('isValidDataUrl rejects a non-data URL', () => {
  assert.equal(isValidDataUrl('https://example.com/foo.png'), false);
});

test('isValidDataUrl rejects empty / non-string', () => {
  assert.equal(isValidDataUrl(''), false);
  assert.equal(isValidDataUrl(null), false);
  assert.equal(isValidDataUrl(undefined), false);
  assert.equal(isValidDataUrl(42), false);
});

test('isValidDataUrl rejects truncated (length < 22)', () => {
  assert.equal(isValidDataUrl('data:x'), false);
});

test('isValidDataUrl rejects non-base64 (no ;base64, marker)', () => {
  assert.equal(isValidDataUrl('data:text/plain,Hello'), false);
});

// ----- decodeDataUrlPayload --------------------------------------------------

test('decodeDataUrlPayload round-trips known bytes', () => {
  // atob("aGVsbG8=") === "hello"
  const url = 'data:text/plain;base64,aGVsbG8=';
  const bytes = decodeDataUrlPayload(url);
  assert.equal(bytes.length, 5);
  assert.equal(String.fromCharCode(...bytes), 'hello');
});

test('decodeDataUrlPayload throws on invalid input', () => {
  assert.throws(() => decodeDataUrlPayload('not a data url'));
});

// ----- buildFileOptions ------------------------------------------------------

test('buildFileOptions defaults match WPP.sendFileMessage signature', () => {
  const opts = buildFileOptions();
  assert.deepEqual(opts, {
    type: 'auto',
    caption: '',
    filename: 'image',
    isAudio: false,
  });
});

test('buildFileOptions honors overrides', () => {
  const opts = buildFileOptions({ caption: 'hi', filename: 'photo.jpg', isAudio: true });
  assert.equal(opts.caption, 'hi');
  assert.equal(opts.filename, 'photo.jpg');
  assert.equal(opts.isAudio, true);
  assert.equal(opts.type, 'auto'); // default kept
});

// ----- sendTextViaWpp --------------------------------------------------------

test('sendTextViaWpp rejects when WPP is missing', async () => {
  const r = await sendTextViaWpp(null, '123@c.us', 'hi');
  assert.equal(r.ok, false);
  assert.match(r.error, /sendTextMessage/);
});

test('sendTextViaWpp rejects when chatId is empty', async () => {
  const wpp = { chat: { sendTextMessage: async () => ({ id: 'x' }) } };
  const r = await sendTextViaWpp(wpp, '', 'hi');
  assert.equal(r.ok, false);
  assert.match(r.error, /chatId/);
});

test('sendTextViaWpp happy path returns msgId from _serialized form', async () => {
  const wpp = {
    chat: {
      sendTextMessage: async () => ({ id: { _serialized: 'ABCDEF123' } }),
    },
  };
  const r = await sendTextViaWpp(wpp, '123@c.us', 'hello');
  assert.equal(r.ok, true);
  assert.equal(r.msgId, 'ABCDEF123');
});

test('sendTextViaWpp happy path falls back to plain id', async () => {
  const wpp = {
    chat: {
      sendTextMessage: async () => ({ id: 'plain-id' }),
    },
  };
  const r = await sendTextViaWpp(wpp, '123@c.us', 'hello');
  assert.equal(r.ok, true);
  assert.equal(r.msgId, 'plain-id');
});

test('sendTextViaWpp catches and reports exceptions', async () => {
  const wpp = {
    chat: {
      sendTextMessage: async () => { throw new Error('boom'); },
    },
  };
  const r = await sendTextViaWpp(wpp, '123@c.us', 'hi');
  assert.equal(r.ok, false);
  assert.equal(r.error, 'boom');
});

// ----- sendFileViaWpp --------------------------------------------------------

test('sendFileViaWpp rejects when WPP missing', async () => {
  const r = await sendFileViaWpp(null, '123@c.us', 'data:image/jpeg;base64,/9j/4AAQ', 'a.jpg', '');
  assert.equal(r.ok, false);
  assert.match(r.error, /sendFileMessage/);
});

test('sendFileViaWpp rejects invalid dataUrl', async () => {
  const wpp = { chat: { sendFileMessage: async () => ({ id: 'x' }) } };
  const r = await sendFileViaWpp(wpp, '123@c.us', 'not a data url', 'a.jpg', '');
  assert.equal(r.ok, false);
  assert.match(r.error, /invalid dataUrl/);
});

test('sendFileViaWpp happy path builds correct options', async () => {
  let capturedArgs = null;
  const wpp = {
    chat: {
      sendFileMessage: async (chatId, dataUrl, opts) => {
        capturedArgs = { chatId, dataUrl, opts };
        return { id: { _serialized: 'FILE_MSG_1' } };
      },
    },
  };
  const dataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD';
  const r = await sendFileViaWpp(wpp, 'group@g.us', dataUrl, 'photo.jpg', 'look at this');
  assert.equal(r.ok, true);
  assert.equal(r.msgId, 'FILE_MSG_1');
  assert.equal(capturedArgs.chatId, 'group@g.us');
  assert.equal(capturedArgs.dataUrl, dataUrl);
  assert.deepEqual(capturedArgs.opts, {
    type: 'auto',
    caption: 'look at this',
    filename: 'photo.jpg',
    isAudio: false,
  });
});

test('sendFileViaWpp catches and reports exceptions', async () => {
  const wpp = {
    chat: {
      sendFileMessage: async () => { throw new Error('upload-failed'); },
    },
  };
  const dataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD';
  const r = await sendFileViaWpp(wpp, 'group@g.us', dataUrl, 'a.jpg', '');
  assert.equal(r.ok, false);
  assert.equal(r.error, 'upload-failed');
});

// ----- disableLinkPreviewFetch ------------------------------------------------

test('disableLinkPreviewFetch sets config to [] when WPP exists', () => {
  const wpp = { config: { linkPreviewApiServers: ['https://a', 'https://b'] } };
  const ok = disableLinkPreviewFetch(wpp);
  assert.equal(ok, true);
  assert.deepEqual(wpp.config.linkPreviewApiServers, []);
});

test('disableLinkPreviewFetch returns false when WPP missing', () => {
  assert.equal(disableLinkPreviewFetch(null), false);
  assert.equal(disableLinkPreviewFetch({}), false);
  assert.equal(disableLinkPreviewFetch({ config: null }), false);
});

test('disableLinkPreviewFetch returns false if config is frozen / throws', () => {
  const wpp = Object.freeze({ config: Object.freeze({}) });
  // Setting a property on the frozen config object throws in strict mode.
  // Our helper catches and returns false — caller is expected to log + carry on.
  assert.equal(disableLinkPreviewFetch(wpp), false);
});
