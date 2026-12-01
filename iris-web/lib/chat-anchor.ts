// Where the chat button sits. Shared by the light launcher (shown before the chat code loads) and the chat itself,
// so the button doesn't jump when the chat loads.
export type Pos = { x: number; y: number };
export type Anchor = { right: boolean; bottom: boolean; dx: number; dy: number };

export const POS_KEY = "iris-chat-position";
export const BUTTON = 56;
export const MARGIN = 12;
export const DEFAULT_ANCHOR: Anchor = { right: true, bottom: true, dx: 20, dy: 20 };

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

// The visual viewport is the part of the page left visible when the phone keyboard is open.
export const vw = () => window.visualViewport?.width || document.documentElement.clientWidth || window.innerWidth;
export const vh = () => window.visualViewport?.height || document.documentElement.clientHeight || window.innerHeight;
export const vTop = () => window.visualViewport?.offsetTop ?? 0;

export function clamp(p: Pos): Pos {
  return {
    x: Math.min(Math.max(MARGIN, p.x), vw() - BUTTON - MARGIN),
    y: Math.min(Math.max(MARGIN, p.y), vh() - BUTTON - MARGIN),
  };
}

export function toAnchor(p: Pos): Anchor {
  const right = p.x + BUTTON / 2 > vw() / 2;
  const bottom = p.y + BUTTON / 2 > vh() / 2;
  return { right, bottom, dx: right ? vw() - p.x - BUTTON : p.x, dy: bottom ? vh() - p.y - BUTTON : p.y };
}

export function fromAnchor(a: Anchor): Pos {
  return clamp({ x: a.right ? vw() - BUTTON - a.dx : a.dx, y: a.bottom ? vh() - BUTTON - a.dy : a.dy });
}

export function loadAnchor(): Anchor {
  const saved = load<Partial<Anchor> | null>(POS_KEY, null);
  if (!saved || typeof saved.right !== "boolean" || !Number.isFinite(saved.dx) || !Number.isFinite(saved.dy)) return DEFAULT_ANCHOR;
  return saved as Anchor;
}
