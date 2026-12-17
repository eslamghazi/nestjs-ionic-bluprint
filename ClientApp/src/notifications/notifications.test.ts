import { describe, expect, it } from 'vitest';
import { parseSse } from './stream';
import { urlBase64ToUint8Array } from './push';

describe('parseSse', () => {
  it('parses complete events and keeps the unfinished tail', () => {
    const { events, rest } = parseSse('event: notification\ndata: {"a":1}\n\nevent: ping\ndata: \n\nevent: notif');
    expect(events).toEqual([{ event: 'notification', data: '{"a":1}' }, { event: 'ping', data: '' }]);
    expect(rest).toBe('event: notif');
  });
  it('joins multi-line data and tolerates CRLF', () => {
    expect(parseSse('data: a\r\ndata: b\r\n\r\n').events).toEqual([{ event: 'message', data: 'a\nb' }]);
  });
});

describe('urlBase64ToUint8Array', () => {
  it('decodes base64url without padding', () => {
    expect([...urlBase64ToUint8Array('-_8')]).toEqual([251, 255]);
  });
});
