import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../../lib/supabase';
import { usernameToEmail, type Role } from '../../domain/username';

export interface Profile {
  id: string;
  username: string;
  full_name: string;
  role: Role;
  is_active: boolean;
}

interface AuthState {
  loading: boolean;
  session: Session | null;
  profile: Profile | null;
  notice: string | null;
  signIn(username: string, password: string): Promise<string | null>;
  signOut(notice?: string): Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);
/** FR-A3: sign out after this long without keyboard/pointer activity. */
const IDLE_MS = 30 * 60 * 1000;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const signOut = useCallback(async (msg?: string) => {
    await supabase.auth.signOut();
    setProfile(null);
    setNotice(msg ?? null);
  }, []);

  // load the profile whenever the session user changes
  useEffect(() => {
    const load = async (s: Session | null) => {
      setSession(s);
      if (!s) { setProfile(null); setLoading(false); return; }
      const { data } = await supabase.from('profiles').select('id, username, full_name, role, is_active').eq('id', s.user.id).maybeSingle();
      if (!data || !data.is_active) { await signOut('Akun tidak aktif. Hubungi admin.'); setLoading(false); return; }
      setProfile(data as Profile);
      setLoading(false);
    };
    supabase.auth.getSession().then(({ data }) => load(data.session));
    // Supabase: don't await other supabase calls inside this callback (deadlock), so defer the load.
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') setTimeout(() => load(s), 0);
      else setSession(s);
    });
    return () => sub.subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // idle timeout
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!session) return;
    const reset = () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => signOut('Sesi berakhir karena tidak ada aktivitas selama 30 menit.'), IDLE_MS);
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => { window.clearTimeout(timer.current); events.forEach((e) => window.removeEventListener(e, reset)); };
  }, [session, signOut]);

  const signIn = useCallback(async (username: string, password: string) => {
    setNotice(null);
    const { error } = await supabase.auth.signInWithPassword({ email: usernameToEmail(username), password });
    if (error) {
      console.error('signIn failed', error);
      if (error.status === 429) return 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.';
      if (error.status === 400 && error.code === 'invalid_credentials') return 'Username atau password salah.';
      // status 0 = the request never got an answer (network, blocked request, server down)
      return error.status ? `Login gagal (${error.status}${error.code ? `: ${error.code}` : ''}).` : 'Tidak bisa terhubung ke server. Periksa koneksi lalu coba lagi.';
    }
    await supabase.rpc('log_login');
    return null;
  }, []);

  return <Ctx.Provider value={{ loading, session, profile, notice, signIn, signOut }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth di luar AuthProvider');
  return v;
}
