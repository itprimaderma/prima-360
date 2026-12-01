// Security (Dec 2026): BA tablets are shared at the counter, so a session left open signs itself out after a period
// without activity. Activity in any tab of the app counts (shared through localStorage).
import { useEffect } from 'react';

export const IDLE_MINUTES = 60;
const KEY = 'prima360.lastActivity';

const now = () => Date.now();
const read = () => { try { return Number(localStorage.getItem(KEY)) || now(); } catch { return now(); } };
const write = (t: number) => { try { localStorage.setItem(KEY, String(t)); } catch { /* private mode: this tab only */ } };

/** True when the last activity is older than the limit (pure, for tests). */
export const isIdle = (last: number, at: number, minutes = IDLE_MINUTES) => at - last > minutes * 60_000;

export function useIdleLogout(active: boolean, onIdle: () => void, minutes = IDLE_MINUTES) {
  useEffect(() => {
    if (!active) return;
    let last = now();
    write(last);
    const touch = () => {
      const t = now();
      if (t - last > 15_000) { last = t; write(t); } // at most every 15 s
    };
    const check = () => { if (isIdle(Math.max(last, read()), now(), minutes)) onIdle(); };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const e of events) window.addEventListener(e, touch, { passive: true });
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(check, 60_000);
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [active, onIdle, minutes]);
}
