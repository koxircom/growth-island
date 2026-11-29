function parseSemverParts(raw: unknown): [number, number, number] | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(trimmed);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  return [major, minor, patch];
}

/** Numeric X.Y.Z comparison; returns true strictly when server is newer than client. */
export function isNewerVersion(server: unknown, client: unknown): boolean {
  const s = parseSemverParts(server);
  const c = parseSemverParts(client);
  if (!s || !c) return false;
  for (let i = 0; i < 3; i++) {
    if (s[i] > c[i]) return true;
    if (s[i] < c[i]) return false;
  }
  return false;
}
