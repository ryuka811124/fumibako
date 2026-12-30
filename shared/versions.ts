/**
 * Version numbers work as in most document systems: drafts are minor versions (0.1, 0.2, 1.1 …),
 * and approving a draft publishes it as the next major version (0.3 → 1.0, 1.2 → 2.0).
 */
export interface VersionNo {
  major: number;
  minor: number;
}

export const label = (v: VersionNo) => `${v.major}.${v.minor}`;

export function parseLabel(s: string): VersionNo | null {
  const m = /^(\d+)\.(\d+)$/.exec(s.trim());
  return m ? { major: Number(m[1]), minor: Number(m[2]) } : null;
}

/** The number for a newly saved file. */
export function nextVersion(latest: VersionNo | null, kind: 'minor' | 'major'): VersionNo {
  if (!latest) return kind === 'major' ? { major: 1, minor: 0 } : { major: 0, minor: 1 };
  return kind === 'major' ? { major: latest.major + 1, minor: 0 } : { major: latest.major, minor: latest.minor + 1 };
}

/** The number an approved draft is published as. A major version is already published. */
export function publishedAs(draft: VersionNo): VersionNo {
  return draft.minor === 0 ? draft : { major: draft.major + 1, minor: 0 };
}

export const isDraft = (v: VersionNo) => v.minor !== 0;

/** Newest first. */
export function compareDesc(a: VersionNo, b: VersionNo): number {
  return b.major - a.major || b.minor - a.minor;
}
