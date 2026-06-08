/**
 * Score encoding: combine the game score with a "earlier is better" tiebreaker
 * so identical scores have a deterministic order in the sorted set.
 *
 *   storedScore = gameScore * 1e10 + (1e10 - 1 - (Date.now() / 1000))
 *
 * Properties:
 *   - higher gameScore → higher storedScore (primary ordering)
 *   - earlier achievement → higher storedScore at the same gameScore (tiebreak)
 *   - JS-double safe for gameScore up to ~9_007_199 (2^53 / 1e10)
 *
 * For larger score spaces, replace with bigint and split into two ZSETs or
 * use Redis Cluster-aware sharding.
 */
export function encodeScore(gameScore: number, atSec: number = Math.floor(Date.now() / 1000)): number {
  const max = 1e10;
  return gameScore * max + (max - 1 - atSec);
}

export function decodeScore(stored: number): { gameScore: number; tiebreaker: number } {
  const max = 1e10;
  const gameScore = Math.floor(stored / max);
  const tiebreaker = stored - gameScore * max;
  return { gameScore, tiebreaker };
}
