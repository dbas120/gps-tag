import { elapsedAt } from './clock';
import { teamOf } from './modes';
import type { EndReason, GameResult, GameState, PlayerResult, Team } from './types';

export function computeResult(s: GameState, at: number, winner: Team | null, reason: EndReason): GameResult {
  const durationMs = Math.max(0, Math.min(elapsedAt(s, at), s.config.durationSec * 1000));
  const players = Object.values(s.players).filter((p) => p.status !== 'spectator');
  const rows: Omit<PlayerResult, 'rank'>[] = players.map((p) => {
    const survived = p.caughtAtElapsedMs === null && p.status !== 'left';
    return {
      playerId: p.id,
      name: p.name,
      initialRole: p.initialRole,
      finalRole: p.role,
      team: teamOf(p.role),
      survived,
      survivalMs: p.caughtAtElapsedMs ?? durationMs,
      tagCount: p.tagCount,
      eliminationReason: p.eliminationReason,
    };
  });
  rows.sort(
    (a, b) =>
      Number(b.team === winner) - Number(a.team === winner) ||
      Number(b.survived) - Number(a.survived) ||
      b.tagCount - a.tagCount ||
      b.survivalMs - a.survivalMs ||
      a.name.localeCompare(b.name),
  );
  return {
    mode: s.config.mode,
    winner,
    reason,
    endedAt: at,
    durationMs,
    playerCount: players.length,
    totalTags: players.filter((p) => p.caughtBy !== null || p.eliminationReason === 'tagged' || p.eliminationReason === 'found').length,
    infectedCount:
      s.config.mode === 'infection' ? players.filter((p) => teamOf(p.initialRole) === 'prey' && teamOf(p.role) === 'hunters').length : 0,
    rankings: rows.map((r, i) => ({ ...r, rank: i + 1 })),
  };
}

export function winnerLabel(r: GameResult): string {
  if (r.winner === null) return r.reason === 'unsafe' ? 'Game stopped for safety' : 'Game ended by host';
  const labels: Record<string, Record<Team, string>> = {
    classic: { hunters: 'The Tagger wins!', prey: 'The Runners win!' },
    infection: { hunters: 'The Infected win!', prey: 'The Survivors win!' },
    hideSeek: { hunters: 'The Seekers win!', prey: 'The Hiders win!' },
  };
  return labels[r.mode][r.winner];
}
