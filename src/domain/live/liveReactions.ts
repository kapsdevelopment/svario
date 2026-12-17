export const liveReactions = [
  { id: 'party', emoji: '🎉', label: 'Feiring' },
  { id: 'laugh', emoji: '😂', label: 'Latter' },
  { id: 'heart', emoji: '❤️', label: 'Hjerte' },
  { id: 'like', emoji: '👍', label: 'Tommel opp' },
  { id: 'clap', emoji: '👏', label: 'Applaus' },
  { id: 'fire', emoji: '🔥', label: 'Flammer' },
  { id: 'wow', emoji: '😮', label: 'Overrasket' },
] as const;

export type LiveReaction = typeof liveReactions[number]['id'];
export type ReactionCounts = Partial<Record<LiveReaction, number>>;
// Per-device RPC payload size, independent of the number shown on the projector.
export const maxReactionBatch = 12;

export function reactionBurst(previous: ReactionCounts, current: ReactionCounts) {
  return liveReactions.map(({ id, emoji }) => ({
    emoji, count: (current[id] ?? 0) - (previous[id] ?? 0),
  })).filter(({ count }) => count > 0);
}
