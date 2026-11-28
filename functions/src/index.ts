import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import {
  commitIntent,
  eventDocId,
  gameDoc,
  MODES,
  winnerLabel,
  type CommittedEvent,
  type GameDoc,
  type Intent,
} from '@gpstag/core';

initializeApp();
const db = getFirestore();

/**
 * Authoritative coordinator for cloud-coordinated games. Each intent document is committed
 * inside a transaction with the shared reducer, so concurrent tags from many phones are
 * serialised into one ordered event log. Host-coordinated games are ignored here: the host phone
 * commits those and writes the results itself.
 */
export const processIntent = onDocumentCreated('games/{gameId}/intents/{intentId}', async (event) => {
  const snap = event.data;
  if (!snap) return;
  const { gameId, intentId } = event.params;
  const gameRef = db.doc(`games/${gameId}`);
  const intentRef = snap.ref;

  await db.runTransaction(async (tx) => {
    const [gameSnap, intentSnap] = await Promise.all([tx.get(gameRef), tx.get(intentRef)]);
    const doc = gameSnap.data() as GameDoc | undefined;
    const raw = intentSnap.data() as (Intent & { status: string }) | undefined;
    if (!doc || !raw || raw.status !== 'pending' || doc.coordination !== 'cloud') return;

    const intent: Intent = { id: intentId, gameId, from: raw.from, sentAt: raw.sentAt, body: raw.body };
    const now = Date.now();
    const r = commitIntent(doc.state, intent, now);
    if (!r.ok) {
      tx.update(intentRef, { status: 'rejected', error: r.error, doneAt: now });
      return;
    }
    if (r.duplicate || !r.event) {
      tx.update(intentRef, { status: 'done', seq: doc.state.processed[intentId] ?? null, doneAt: now });
      return;
    }
    tx.set(gameRef, gameDoc(r.state, now));
    tx.set(gameRef.collection('events').doc(eventDocId(r.event.seq)), r.event);
    tx.update(intentRef, { status: 'done', seq: r.event.seq, doneAt: now });
  });
});

/** Server time for client clock sync (Cristian's algorithm on the client). */
export const serverTime = onCall(() => ({ now: Date.now() }));

/**
 * Push notifications for notable events, for players whose app is backgrounded. Works for both
 * coordination modes since both write events/{seq}. Delivered through the Expo push service.
 */
export const notifyEvent = onDocumentCreated('games/{gameId}/events/{seq}', async (event) => {
  const ev = event.data?.data() as CommittedEvent | undefined;
  if (!ev) return;
  const gameSnap = await db.doc(`games/${event.params.gameId}`).get();
  const doc = gameSnap.data() as GameDoc | undefined;
  if (!doc) return;
  const s = doc.state;
  const mode = MODES[s.config.mode];
  const actor = s.players[ev.from];
  let title = s.config.name;
  let body: string | null = null;
  switch (ev.body.type) {
    case 'start':
      body = `${mode.label} is starting — open the app!`;
      break;
    case 'confirmTag':
      body = actor ? mode.tagNotice(actor.name) : null;
      break;
    case 'reportOutOfBounds':
      body = actor ? `${actor.name} was eliminated for leaving the play area.` : null;
      break;
    case 'pause':
      if (ev.body.emergency) {
        title = 'EMERGENCY PAUSE';
        body = ev.body.reason ? `Stop where you are: ${ev.body.reason}` : 'Stop where you are.';
      }
      break;
    case 'timeUp':
    case 'endGame':
      body = s.result ? winnerLabel(s.result) : 'The game has ended.';
      break;
    default:
      break;
  }
  if (!body) return;

  const ids = Object.values(s.players)
    .filter((p) => p.status !== 'left' && p.id !== ev.from)
    .map((p) => p.id);
  if (!ids.length) return;
  const users = await db.getAll(...ids.map((id) => db.doc(`users/${id}`)));
  const tokens = users.map((u) => u.get('expoPushToken') as string | undefined).filter((t): t is string => !!t);
  if (!tokens.length) return;

  const messages = tokens.map((to) => ({ to, title, body, sound: 'default', priority: 'high', data: { gameId: s.id } }));
  for (let i = 0; i < messages.length; i += 100) {
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(messages.slice(i, i + 100)),
    });
    if (!res.ok) logger.warn('Expo push failed', res.status, await res.text());
  }
});

/** Lets a client confirm a join code maps to a live game before subscribing. */
export const resolveCode = onCall(async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const code = String(req.data?.code ?? '').toUpperCase();
  const snap = await db.doc(`codes/${code}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'No game with that code.');
  return { gameId: snap.get('gameId') as string };
});
