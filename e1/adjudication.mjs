// The owner decides which passages describe the same finding. Credit compares it with the two locked originals only,
// so "AI only" means the owner's first review missed it. It cannot say the owner would never have found it.
export function adjudicate({ owner, passage, support }) {
  const origin = owner ? (passage ? 'both' : 'human') : passage ? 'ai' : 'neither';
  const credit = support === 'supported' ? { both: 'agreement', human: 'human', ai: 'ai', neither: 'later' }[origin] : support || 'pending';
  return { origin, credit };
}

export const labels = {
  both: 'Both originals', human: 'Owner only', ai: 'AI only', neither: 'Neither original',
  agreement: 'Independent agreement', later: 'Found after reveal',
  unsupported: 'Unsupported', unresolved: 'Unresolved', pending: 'Evidence decision pending',
};
