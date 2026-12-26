// The owner decides which passages describe the same finding. Preserve
// original overlap even when the second reading or the evidence differs.
export function adjudicate({ owner, passage, prior, support }, complete) {
  const origin = owner ? (passage ? 'both' : 'human') : passage ? 'ai' : 'neither';
  const reading = prior && prior !== 'absent' ? 'matched' : prior === 'absent' && complete ? 'absent' : 'unknown';
  let credit = support || 'pending';
  if (support === 'supported') {
    if (owner) credit = passage ? 'agreement' : 'human';
    else if (reading === 'matched') credit = 'rediscovery';
    else if (passage) credit = reading === 'absent' ? 'additional' : 'unknown';
    else credit = 'later';
  }
  return { origin, reading, credit };
}

export const labels = {
  both: 'Both originals', human: 'Owner only', ai: 'AI only', neither: 'Neither original',
  agreement: 'Independent agreement', rediscovery: 'Found on the second reading',
  additional: 'Additional AI contribution', unknown: 'Additional contribution unknown',
  later: 'Owner finding after reveal', unsupported: 'Unsupported', unresolved: 'Unresolved',
  pending: 'Evidence decision pending',
};
