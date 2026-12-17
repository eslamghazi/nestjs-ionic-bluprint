import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { request } from '../api/fetcher';
import { isSignedIn, subscribe } from '../auth/session';
import { notificationsKey, type NotificationItem } from './api';

export interface SseEvent {
  event: string;
  data: string;
}

/** Splits a text/event-stream buffer into complete events; the unfinished tail is returned to be prepended to the next chunk. */
export function parseSse(buffer: string): { events: SseEvent[]; rest: string } {
  const parts = buffer.split(/\r?\n\r?\n/);
  const rest = parts.pop() ?? '';
  const events = parts.flatMap((block) => {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    return data.length || event !== 'message' ? [{ event, data: data.join('\n') }] : [];
  });
  return { events, rest };
}

/**
 * Keeps one live connection to /api/notifications/stream while signed in; a new notification refreshes the
 * inbox and badge at once. `onNew` is where a toast goes. Mount it once (e.g. in the app shell).
 * fetch, not EventSource: EventSource cannot send the Authorization header.
 */
export function useNotificationStream(onNew?: (n: NotificationItem) => void) {
  const qc = useQueryClient();
  useEffect(() => {
    let ctl: AbortController | undefined;
    let stopped = false;
    let retry = 1000;

    const run = async () => {
      while (!stopped && isSignedIn()) {
        ctl = new AbortController();
        try {
          const res = await request('/api/notifications/stream', { headers: { Accept: 'text/event-stream' }, signal: ctl.signal });
          if (!res.ok || !res.body) throw new Error(String(res.status));
          retry = 1000;
          const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
          let buf = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            const parsed = parseSse(buf + value);
            buf = parsed.rest;
            for (const e of parsed.events) {
              if (e.event !== 'notification') continue;
              qc.invalidateQueries({ queryKey: notificationsKey });
              try {
                onNew?.(JSON.parse(e.data) as NotificationItem);
              } catch {
                /* a bad payload must not kill the stream */
              }
            }
          }
        } catch {
          if (stopped) return;
        }
        await new Promise((r) => setTimeout(r, retry));
        retry = Math.min(retry * 2, 30_000); // backoff: a down server is not hammered
      }
    };

    void run();
    const unsub = subscribe(() => {
      if (!isSignedIn()) ctl?.abort(); // signed out: drop the connection; the loop ends
    });
    return () => {
      stopped = true;
      ctl?.abort();
      unsub();
    };
  }, [qc, onNew]);
}
