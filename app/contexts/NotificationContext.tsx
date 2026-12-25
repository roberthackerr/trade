'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { API_BASE_PATH } from '../lib/fx';

export type AppNotification = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  amount_micro: number | null;
  currency: string | null;
  link: string | null;
  is_read: number;
  created_at: number;
};

export type ToastVariant = 'gain' | 'loss' | 'success' | 'error' | 'info';

export type ToastInput = {
  variant: ToastVariant;
  title: string;
  body?: string;
  href?: string;
  durationMs?: number;
};

type ToastItem = ToastInput & { id: string; durationMs: number };

type NotificationContextValue = {
  notifications: AppNotification[];
  unread: number;
  authed: boolean;
  refresh: () => Promise<void>;
  markAllRead: () => Promise<void>;
  markRead: (id: string) => Promise<void>;
  pushToast: (toast: ToastInput) => void;
};

const NotificationContext = createContext<NotificationContextValue | undefined>(undefined);

const TOASTABLE_TYPES = new Set(['gain', 'loss', 'deposit', 'withdrawal_paid']);
const TOASTED_STORAGE_KEY = 'arx-toasted-notifications';

function variantForType(type: string): ToastVariant {
  if (type === 'gain') return 'gain';
  if (type === 'loss') return 'loss';
  if (type === 'deposit' || type === 'withdrawal_paid') return 'success';
  return 'info';
}

function loadToastedIds(): Set<string> {
  try {
    const raw = window.sessionStorage.getItem(TOASTED_STORAGE_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function persistToastedIds(ids: Set<string>) {
  try {
    window.sessionStorage.setItem(TOASTED_STORAGE_KEY, JSON.stringify([...ids].slice(-100)));
  } catch {
    // Session storage can be unavailable; toasts still work without it.
  }
}

function ToastIcon({ variant }: { variant: ToastVariant }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'h-4 w-4',
    'aria-hidden': true,
  };
  if (variant === 'gain') {
    return (
      <svg {...common}>
        <path d="M4 16.5 9.5 11l3.5 3.5L20 7" />
        <path d="M15 7h5v5" />
      </svg>
    );
  }
  if (variant === 'loss') {
    return (
      <svg {...common}>
        <path d="M4 7.5 9.5 13l3.5-3.5L20 17" />
        <path d="M15 17h5v-5" />
      </svg>
    );
  }
  if (variant === 'success') {
    return (
      <svg {...common}>
        <path d="m5 13 4 4L19 7" />
      </svg>
    );
  }
  if (variant === 'error') {
    return (
      <svg {...common}>
        <path d="M12 6v8M12 17.5v.5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6" />
      <path d="M10 20a2 2 0 0 0 4 0" />
    </svg>
  );
}

const VARIANT_STYLE: Record<
  ToastVariant,
  { border: string; background: string; iconBg: string; iconColor: string; bar: string }
> = {
  gain: {
    border: 'color-mix(in srgb, var(--positive) 50%, transparent)',
    background:
      'linear-gradient(135deg, color-mix(in srgb, var(--positive) 20%, var(--bg-elevated)), var(--bg-elevated) 62%)',
    iconBg: 'color-mix(in srgb, var(--positive) 22%, transparent)',
    iconColor: 'var(--positive)',
    bar: 'var(--positive)',
  },
  loss: {
    border: 'color-mix(in srgb, var(--negative) 50%, transparent)',
    background:
      'linear-gradient(135deg, color-mix(in srgb, var(--negative) 16%, var(--bg-elevated)), var(--bg-elevated) 62%)',
    iconBg: 'color-mix(in srgb, var(--negative) 20%, transparent)',
    iconColor: 'var(--negative)',
    bar: 'var(--negative)',
  },
  success: {
    border: 'color-mix(in srgb, var(--accent) 45%, transparent)',
    background:
      'linear-gradient(135deg, color-mix(in srgb, var(--accent) 16%, var(--bg-elevated)), var(--bg-elevated) 62%)',
    iconBg: 'var(--accent-soft)',
    iconColor: 'var(--accent)',
    bar: 'var(--accent)',
  },
  error: {
    border: 'color-mix(in srgb, var(--negative) 50%, transparent)',
    background: 'var(--bg-elevated)',
    iconBg: 'color-mix(in srgb, var(--negative) 20%, transparent)',
    iconColor: 'var(--negative)',
    bar: 'var(--negative)',
  },
  info: {
    border: 'var(--border-subtle)',
    background: 'var(--bg-elevated)',
    iconBg: 'var(--accent-soft)',
    iconColor: 'var(--accent)',
    bar: 'var(--accent)',
  },
};

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [authed, setAuthed] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastedIdsRef = useRef<Set<string>>(new Set());

  const dismissToast = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const pushToast = useCallback(
    (input: ToastInput) => {
      const id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`;
      const durationMs = input.durationMs ?? (input.variant === 'gain' ? 8000 : 6000);
      setToasts((current) => [...current.slice(-3), { ...input, id, durationMs }]);
      window.setTimeout(() => dismissToast(id), durationMs);
    },
    [dismissToast],
  );

  const refresh = useCallback(async () => {
    let data: { notifications?: AppNotification[]; unread?: number } | null = null;
    type NotificationsPayload = { notifications?: AppNotification[]; unread?: number };
    try {
      const response = await fetch(`${API_BASE_PATH}/api/notifications?limit=30`, {
        cache: 'no-store',
      });
      if (response.status === 401) {
        setAuthed(false);
        setNotifications([]);
        setUnread(0);
        return;
      }
      if (!response.ok) return;
      data = (await response.json()) as NotificationsPayload;
    } catch {
      return;
    }
    if (!data) return;
    setAuthed(true);
    const items = data.notifications ?? [];
    setNotifications(items);
    setUnread(data.unread ?? 0);

    if (!toastedIdsRef.current.size) {
      toastedIdsRef.current = loadToastedIds();
    }
    const candidates = items.filter(
      (item) => item.is_read === 0 && TOASTABLE_TYPES.has(item.type) && !toastedIdsRef.current.has(item.id),
    );
    if (candidates.length > 0) {
      const shown = candidates.slice(0, 2);
      for (const candidate of shown) {
        pushToast({
          variant: variantForType(candidate.type),
          title: candidate.title,
          body: candidate.body ?? undefined,
          href: candidate.link ?? undefined,
        });
      }
      // Only mark the notifications actually shown: the rest will be
      // toasted on a later refresh instead of being silently swallowed.
      for (const candidate of shown) toastedIdsRef.current.add(candidate.id);
      persistToastedIds(toastedIdsRef.current);
    }
  }, [pushToast]);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 15_000);
    const onFocus = () => void refresh();
    const onChanged = () => void refresh();
    window.addEventListener('focus', onFocus);
    window.addEventListener('arx-notifications-refresh', onChanged);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('arx-notifications-refresh', onChanged);
    };
  }, [refresh]);

  const markAllRead = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE_PATH}/api/notifications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!response.ok) return;
      const data = (await response.json()) as { unread?: number };
      setUnread(data.unread ?? 0);
      setNotifications((current) => current.map((item) => ({ ...item, is_read: 1 })));
    } catch {
      // Keep showing the last known list.
    }
  }, []);

  const markRead = useCallback(async (id: string) => {
    try {
      const response = await fetch(`${API_BASE_PATH}/api/notifications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      if (!response.ok) return;
      const data = (await response.json()) as { unread?: number };
      setUnread(data.unread ?? 0);
      setNotifications((current) =>
        current.map((item) => (item.id === id ? { ...item, is_read: 1 } : item)),
      );
    } catch {
      // Keep showing the last known list.
    }
  }, []);

  const value: NotificationContextValue = {
    notifications,
    unread,
    authed,
    refresh,
    markAllRead,
    markRead,
    pushToast,
  };

  return (
    <NotificationContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-20 right-3 z-[80] flex w-[min(92vw,360px)] flex-col gap-2 md:bottom-5 md:right-5"
      >
        {toasts.map((toast) => {
          const style = VARIANT_STYLE[toast.variant];
          const card = (
            <>
              <span
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full"
                style={{ background: style.iconBg, color: style.iconColor }}
              >
                <ToastIcon variant={toast.variant} />
              </span>
              <span className="min-w-0 flex-1 pr-4">
                <span
                  className={`block truncate text-[13px] font-semibold text-[color:var(--text-primary)] ${
                    toast.variant === 'gain' ? 'text-[15px]' : ''
                  }`}
                >
                  {toast.title}
                </span>
                {toast.body && (
                  <span className="mt-0.5 block text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
                    {toast.body}
                  </span>
                )}
              </span>
              <span
                aria-hidden
                className="absolute inset-x-0 bottom-0 h-0.5 origin-left toast-progress"
                style={{ background: style.bar, animationDuration: `${toast.durationMs}ms` }}
              />
            </>
          );
          const className =
            'toast-in pointer-events-auto relative flex items-start gap-3 overflow-hidden rounded-2xl border p-3.5 shadow-2xl backdrop-blur-xl';
          const cardStyle = { borderColor: style.border, background: style.background };
          return (
            <div key={toast.id} className="relative">
              {toast.href ? (
                <a href={toast.href} className={`${className} no-underline`} style={cardStyle}>
                  {card}
                </a>
              ) : (
                <div className={className} style={cardStyle}>
                  {card}
                </div>
              )}
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => dismissToast(toast.id)}
                className="absolute right-2 top-2 grid h-6 w-6 place-items-center rounded-full text-[color:var(--text-muted)] transition hover:bg-white/10 hover:text-[color:var(--text-primary)]"
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
          );
        })}
      </div>
    </NotificationContext.Provider>
  );
}

export function useNotifications(): NotificationContextValue {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error('useNotifications must be used within NotificationProvider');
  return ctx;
}

export function useToast() {
  return useNotifications().pushToast;
}
