const STORAGE_KEY = 'meridian_public_share_origin';
const TOKEN_REGEX = /^[a-zA-Z0-9_-]{24,128}$/;

export function isPrivateStudioDevHost(urlOrHost: string): boolean {
  try {
    const host = urlOrHost.includes('://')
      ? new URL(urlOrHost).hostname
      : urlOrHost;
    return host.startsWith('ais-dev-');
  } catch {
    return urlOrHost.includes('ais-dev-');
  }
}

export function getDefaultPublicOrigin(): string {
  if (typeof window === 'undefined') return '';
  const { origin, hostname, protocol } = window.location;
  if (hostname.startsWith('ais-dev-')) {
    return `${protocol}//${hostname.replace(/^ais-dev-/, 'ais-pre-')}`;
  }
  return origin;
}

export function getStoredPublicOrigin(): string {
  if (typeof window === 'undefined') return '';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)?.trim() ?? '';
    if (saved && !isPrivateStudioDevHost(saved)) {
      return saved.replace(/\/+$/, '');
    }
  } catch {
    // ignore storage access issues
  }
  return getDefaultPublicOrigin();
}

export function saveStoredPublicOrigin(value: string): string {
  const cleaned = value.trim().replace(/\/+$/, '');
  const resolved =
    cleaned && !isPrivateStudioDevHost(cleaned)
      ? cleaned
      : getDefaultPublicOrigin();
  try {
    window.localStorage.setItem(STORAGE_KEY, resolved);
  } catch {
    // ignore
  }
  return resolved;
}

export function buildSharedAttendanceUrl(
  token: string,
  customOrigin?: string
): string {
  const candidate = (customOrigin?.trim() || getStoredPublicOrigin()).replace(/\/+$/, '');
  const safeOrigin = isPrivateStudioDevHost(candidate)
    ? getDefaultPublicOrigin()
    : candidate;
  return `${safeOrigin}/?shared-attendance=${encodeURIComponent(token)}`;
}

export function getSharedTokenFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const queryToken =
    params.get('shared-attendance') ?? params.get('kiosk') ?? '';
  if (TOKEN_REGEX.test(queryToken)) {
    return queryToken;
  }

  const match = window.location.pathname.match(
    /^\/shared-attendance\/([a-zA-Z0-9_-]{24,128})\/?$/
  );
  if (match && TOKEN_REGEX.test(match[1])) {
    return match[1];
  }

  return null;
}
