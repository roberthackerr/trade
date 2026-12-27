/**
 * Client-safe profile primitives shared by the settings UI, avatar upload,
 * leaderboard and auth endpoints.
 */

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;
export const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;

/** Normalize a typed username and return null when it is not acceptable. */
export function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  return USERNAME_PATTERN.test(value) ? value : null;
}

export const AVATAR_MAX_BYTES = 300 * 1024;
export const AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Build the public, versioned URL for a user's uploaded avatar. */
export function avatarUrlFor(
  userId: string | null | undefined,
  updatedAt: number | null | undefined,
): string | null {
  if (!userId || !updatedAt) return null;
  return `/api/avatar?id=${encodeURIComponent(userId)}&v=${Math.trunc(updatedAt)}`;
}

/** Match a file signature so a renamed non-image cannot be stored as an avatar. */
export function matchesAvatarSignature(bytes: Uint8Array, mime: string): boolean {
  if (mime === 'image/jpeg') {
    return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      bytes.length > 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    );
  }
  if (mime === 'image/webp') {
    return (
      bytes.length > 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}
