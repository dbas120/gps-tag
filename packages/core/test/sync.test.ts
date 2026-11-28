import { describe, expect, it } from 'vitest';
import { gameClock } from '../src/clock';
import { destination } from '../src/geo';
import { CENTER, FakeCloud, hostGame, join, makePhone, Net, snapshotsEqual, type Phone } from './harness';

async function startAll(net: Net, phones: Phone[]) {
  await Promise.all(phones.map((p) => p.session.start()));
  net.flush();
}

const sessions = (ps: Phone[]) => ps.map((p) => p.session);

describe('offline mesh (host coordinates)', () => {
  it('relays through a chain of phones so far players still reach the host', async () => {
    const net = new Net();
    const state = hostGame(net);
    const host = makePhone(net, state.id, 'host', { initial: state });
    const ps = ['p1', 'p2', 'p3', 'p4'].map((id, i) => makePhone(net, state.id, id, { skew: (i + 1) * 3700 }));
    const all = [host, ...ps];
    host.radio.link(ps[0].radio);
    ps[0].radio.link(ps[1].radio);
    ps[1].radio.link(ps[2].radio);
    ps[2].radio.link(ps[3].radio);
    await startAll(net, all);

    for (const p of ps) join(p);
    net.flush();
    expect(Object.keys(host.session.state!.players)).toHaveLength(5);
    expect(snapshotsEqual(all)).toBe(true);

    host.session.submit({ type: 'setRole', playerId: 'host', role: 'tagger' });
    host.session.submit({ type: 'start' });
    net.advance(7000, sessions(all));
    for (const p of all) expect(gameClock(p.session.state!, p.session.now()).phase).toBe('active');

    // Clocks agree with the host despite multi-second device skew.
    for (const p of ps) expect(Math.abs(p.session.now() - host.session.now())).toBeLessThan(50);

    ps[3].session.submit({ type: 'confirmTag', taggerId: 'host' });
    net.flush();
    for (const p of all) expect(p.session.state!.players.p4.status).toBe('eliminated');
    expect(snapshotsEqual(all)).toBe(true);
    expect(ps[3].session.pendingCount).toBe(0);
    expect(host.notices.some((n) => n.text === 'p4 was tagged!')).toBe(true);
    expect(host.session.state!.history.at(-1)!.text).toBe('p4 was tagged! (by Host)');
    expect(ps[3].notices.some((n) => n.text.startsWith('You were tagged'))).toBe(true);
    expect(ps[3].session.connectionStatus()).toBe('bluetooth');
  });

  it('fragments large snapshots over small Bluetooth frames', async () => {
    const net = new Net();
    const state = hostGame(net);
    const host = makePhone(net, state.id, 'host', { initial: state, maxFrame: 600 });
    const crowd = Array.from({ length: 12 }, (_, i) => makePhone(net, state.id, `c${i}`, { maxFrame: 600 }));
    for (const c of crowd) host.radio.link(c.radio);
    await startAll(net, [host, ...crowd]);
    for (const c of crowd) join(c, `Player with a long name ${c.id}`);
    net.flush();
    const late = makePhone(net, state.id, 'late', { maxFrame: 600 });
    crowd[5].radio.link(late.radio);
    await startAll(net, [late]);
    expect(JSON.stringify(host.session.state).length).toBeGreaterThan(3000);
    expect(late.session.state?.seq).toBe(host.session.state!.seq);
    join(late);
    net.flush();
    expect(snapshotsEqual([host, ...crowd, late])).toBe(true);
  });

  it('fails over to the next host when the host leaves', async () => {
    const net = new Net();
    const state = hostGame(net);
    const host = makePhone(net, state.id, 'host', { initial: state });
    const a = makePhone(net, state.id, 'a');
    const b = makePhone(net, state.id, 'b');
    const c = makePhone(net, state.id, 'c');
    for (const p of [a, b, c]) host.radio.link(p.radio);
    a.lan.link(b.lan);
    b.lan.link(c.lan);
    await startAll(net, [host, a, b, c]);
    for (const p of [a, b, c]) {
      join(p);
      net.advance(1000, sessions([host, a, b, c]));
    }
    host.session.submit({ type: 'setRole', playerId: 'b', role: 'tagger' });
    host.session.submit({ type: 'start' });
    net.advance(7000, sessions([host, a, b, c]));

    host.session.submit({ type: 'leave' });
    net.flush();
    for (const p of [a, b, c]) p.session.tick();
    expect(a.session.isAuthority).toBe(true);

    for (const p of [a, b, c]) host.radio.unlink(p.radio);
    c.session.submit({ type: 'confirmTag', taggerId: 'b' });
    net.advance(2000, sessions([a, b, c]));
    expect(a.session.state!.players.c.status).toBe('eliminated');
    expect(snapshotsEqual([a, b, c])).toBe(true);
    expect(c.session.connectionStatus()).toBe('lan');
  });
});

describe('hybrid connectivity', () => {
  async function cloudGame() {
    const net = new Net();
    const cloud = new FakeCloud(net);
    const state = hostGame(net, { offlineEnabled: false }, 'cloud');
    cloud.host(state);
    const host = makePhone(net, state.id, 'host', { cloud });
    const a = makePhone(net, state.id, 'a', { cloud, skew: -2500 });
    const b = makePhone(net, state.id, 'b', { cloud, skew: 1800 });
    const c = makePhone(net, state.id, 'c', { cloud });
    const all = [host, a, b, c];
    await startAll(net, all);
    for (const p of [a, b, c]) join(p);
    net.flush();
    host.session.submit({ type: 'setRole', playerId: 'host', role: 'tagger' });
    host.session.submit({ type: 'start' });
    net.advance(7000, sessions(all));
    return { net, cloud, host, a, b, c, all };
  }

  it('switches to Bluetooth when internet drops, bridging through a neighbour', async () => {
    const { net, cloud, host, a, b, all } = await cloudGame();
    expect(a.session.connectionStatus()).toBe('online');
    a.radio.link(b.radio);
    a.cloud!.setOnline(false);
    net.flush();
    expect(a.session.connectionStatus()).toBe('bluetooth');

    a.session.submit({ type: 'confirmTag', taggerId: 'host' });
    net.flush();
    expect(cloud.stored!.players.a.status).toBe('eliminated');
    expect(host.session.state!.players.a.status).toBe('eliminated');
    expect(a.session.state!.players.a.status).toBe('eliminated');
    expect(a.session.pendingCount).toBe(0);
    expect(snapshotsEqual(all)).toBe(true);
    for (const p of all) expect(Math.abs(p.session.now() - net.t)).toBeLessThan(100);
  });

  it('queues actions while fully offline and syncs when reconnected', async () => {
    const { net, cloud, host, c, all } = await cloudGame();
    c.cloud!.setOnline(false);
    net.flush();
    c.session.submit({ type: 'confirmTag', taggerId: 'host' });
    host.session.submit({ type: 'pause', emergency: true, reason: 'Dog off leash' });
    net.advance(4000, sessions(all));
    host.session.submit({ type: 'resume' });
    net.advance(6000, sessions(all));
    expect(c.session.connectionStatus()).toBe('reconnecting');
    net.advance(50_000, sessions(all));
    expect(c.session.connectionStatus()).toBe('offline');
    expect(c.session.pendingCount).toBe(1);
    expect(c.session.state!.pause.totalMs).toBe(0);

    c.cloud!.setOnline(true);
    net.advance(5000, sessions(all));
    expect(c.session.pendingCount).toBe(0);
    expect(cloud.stored!.players.c.status).toBe('eliminated');
    expect(c.session.state!.pause.totalMs).toBeGreaterThan(0);
    expect(snapshotsEqual(all)).toBe(true);
  });

  it('host-coordinated game: remote online players and local Bluetooth players share one game', async () => {
    const net = new Net();
    const cloud = new FakeCloud(net);
    const state = hostGame(net);
    cloud.host(state);
    const host = makePhone(net, state.id, 'host', { cloud, initial: state });
    const remote = makePhone(net, state.id, 'remote', { cloud });
    const local = makePhone(net, state.id, 'local');
    host.radio.link(local.radio);
    const all = [host, remote, local];
    await startAll(net, all);
    join(remote);
    join(local);
    net.flush();
    expect(Object.keys(local.session.state!.players).sort()).toEqual(['host', 'local', 'remote']);
    expect(snapshotsEqual(all)).toBe(true);

    // An intent arriving over both cloud and mesh is committed exactly once.
    host.radio.link(remote.radio);
    const seq = host.session.state!.seq;
    remote.session.submit({ type: 'leave' });
    net.flush();
    expect(host.session.state!.seq).toBe(seq + 1);
    expect(snapshotsEqual(all)).toBe(true);
  });
});

describe('gameplay through sessions', () => {
  async function meshGame(cfg: Parameters<typeof hostGame>[1] = {}) {
    const net = new Net();
    const state = hostGame(net, cfg);
    const host = makePhone(net, state.id, 'host', { initial: state });
    const a = makePhone(net, state.id, 'a');
    const b = makePhone(net, state.id, 'b');
    host.lan.link(a.lan);
    host.lan.link(b.lan);
    const all = [host, a, b];
    await startAll(net, all);
    join(a);
    join(b);
    net.flush();
    const hunter = cfg.mode === 'hideSeek' ? 'seeker' : cfg.mode === 'infection' ? 'infected' : 'tagger';
    host.session.submit({ type: 'setRole', playerId: 'host', role: hunter });
    host.session.submit({ type: 'start' });
    net.advance(6000, sessions(all));
    return { net, host, a, b, all };
  }

  const fix = (net: Net, m: number, bearing = 90) => ({ ...destination(CENTER, m, bearing), accuracy: 6, ts: net.t, heading: null, speed: 1 });

  it('enforces location visibility for hide & seek', async () => {
    const { net, host, a, b } = await meshGame({ mode: 'hideSeek', headStartSec: 30 });
    a.session.updateOwnLocation(fix(net, 50));
    b.session.updateOwnLocation(fix(net, 80, 180));
    host.session.updateOwnLocation(fix(net, 10, 270));
    net.flush();
    expect(host.session.locations.has('a')).toBe(true);
    expect(host.session.visibleLocations().map((v) => v.player.id)).toEqual([]);
    expect(a.session.visibleLocations().map((v) => v.player.id)).toEqual(['host']);
  });

  it('eliminates a runner who stays out of bounds past the grace period', async () => {
    const { net, a, all } = await meshGame({ outOfBoundsGraceSec: 12 });
    for (let i = 0; i < 6; i++) {
      a.session.updateOwnLocation(fix(net, 800));
      net.advance(3000, sessions(all));
    }
    expect(a.notices.some((n) => n.text.startsWith('Out of bounds!'))).toBe(true);
    for (const p of all) expect(p.session.state!.players.a.eliminationReason).toBe('boundary');
  });

  it('ends the game on time on every phone with the same result', async () => {
    const { net, host, all } = await meshGame({ durationSec: 120 });
    net.advance(121_000, sessions(all));
    for (const p of all) {
      expect(p.session.state!.phase).toBe('ended');
      expect(p.session.state!.result!.winner).toBe('prey');
    }
    expect(snapshotsEqual(all)).toBe(true);
    expect(host.session.state!.history.filter((h) => h.type === 'timeUp')).toHaveLength(1);
  });
});

describe('scale', () => {
  it('40 phones in a patchy park-wide mesh play a full Infection game and agree on everything', async () => {
    const net = new Net();
    const cloud = new FakeCloud(net);
    const state = hostGame(net, { mode: 'infection', maxPlayers: 50 });
    cloud.host(state);
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const host = makePhone(net, state.id, 'host', { cloud, initial: state, maxFrame: 4000 });
    const phones = [host];
    for (let i = 0; i < 39; i++) {
      // a third of the players have mobile data; everyone has Bluetooth
      phones.push(makePhone(net, state.id, `p${i}`, { cloud, online: rnd() < 0.33, skew: Math.round((rnd() - 0.5) * 8000), maxFrame: 4000 }));
    }
    // Random geometric graph: players scattered over ~600 m, Bluetooth reaches ~120 m.
    const pos = phones.map(() => ({ x: rnd() * 600, y: rnd() * 600 }));
    pos[0] = { x: 300, y: 300 };
    const links: [number, number][] = [];
    for (let i = 0; i < phones.length; i++)
      for (let j = i + 1; j < phones.length; j++)
        if (Math.hypot(pos[i].x - pos[j].x, pos[i].y - pos[j].y) < 150) {
          phones[i].radio.link(phones[j].radio);
          links.push([i, j]);
        }
    // Make sure nobody is stranded: chain any isolated phone to its nearest neighbour.
    for (let i = 1; i < phones.length; i++) {
      if (phones[i].radio.peers().length) continue;
      const j = phones
        .map((_, k) => k)
        .filter((k) => k !== i)
        .sort((a, b) => Math.hypot(pos[i].x - pos[a].x, pos[i].y - pos[a].y) - Math.hypot(pos[i].x - pos[b].x, pos[i].y - pos[b].y))[0];
      phones[i].radio.link(phones[j].radio);
    }
    await startAll(net, phones);
    for (const p of phones.slice(1)) {
      join(p);
      net.advance(200, sessions(phones));
    }
    net.advance(5000, sessions(phones));
    expect(Object.keys(host.session.state!.players)).toHaveLength(40);

    host.session.submit({ type: 'randomizeRoles', hunters: 3, seed: 99 });
    host.session.submit({ type: 'start' });
    net.advance(8000, sessions(phones));

    // Infect survivors one by one, dropping and restoring random links as people move around.
    for (let round = 0; round < 60; round++) {
      const s = host.session.state!;
      if (s.phase === 'ended') break;
      const survivors = Object.values(s.players).filter((p) => p.role === 'survivor' && p.status === 'active');
      const hunters = Object.values(s.players).filter((p) => p.role === 'infected' && p.status === 'active');
      const pick = survivors[Math.floor(rnd() * survivors.length)];
      const victim = phones.find((p) => p.id === pick.id);
      expect(victim).toBeDefined();
      victim!.session.submit({ type: 'confirmTag', taggerId: hunters[Math.floor(rnd() * hunters.length)].id });
      const [a, b] = links[Math.floor(rnd() * links.length)];
      phones[a].radio.unlink(phones[b].radio);
      net.advance(3000, sessions(phones));
      phones[a].radio.link(phones[b].radio);
      net.advance(2000, sessions(phones));
    }
    net.advance(10_000, sessions(phones));
    const final = host.session.state!;
    expect(final.phase).toBe('ended');
    expect(final.result!.winner).toBe('hunters');
    expect(final.result!.infectedCount).toBe(37);
    expect(snapshotsEqual(phones)).toBe(true);
    for (const p of phones) expect(p.session.pendingCount).toBe(0);
    for (const p of phones) expect(Math.abs(p.session.now() - host.session.now())).toBeLessThan(100);
  });
});
