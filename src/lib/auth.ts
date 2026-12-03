import { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { getSupabaseClient } from '@/lib/supabase';

type AdminSession = {
  isAdmin: boolean;
  loading: boolean;
  user: User | null;
};

async function checkAdmin(userId: string): Promise<boolean> {
  const { data, error } = await getSupabaseClient()
    .from('admins')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw new Error(`Gagal memverifikasi akses admin: ${error.message}`);
  return Boolean(data);
}

export async function signInAdmin(email: string, password: string): Promise<User> {
  const client = getSupabaseClient();
  const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(`Login gagal: ${error.message}`);
  if (!data.user) throw new Error('Login berhasil tetapi akun pengguna tidak ditemukan.');

  try {
    if (await checkAdmin(data.user.id)) return data.user;
  } catch (verificationError) {
    await client.auth.signOut();
    throw verificationError;
  }

  const { error: signOutError } = await client.auth.signOut();
  if (signOutError) throw new Error(`Akun ini bukan admin. Sesi gagal ditutup: ${signOutError.message}`);
  throw new Error('Akun ini bukan admin');
}

export async function signOutAdmin(): Promise<void> {
  const { error } = await getSupabaseClient().auth.signOut();
  if (error) throw new Error(`Gagal keluar dari akun admin: ${error.message}`);
}

export function useAdminSession(): AdminSession {
  const [session, setSession] = useState<AdminSession>({
    isAdmin: false,
    loading: true,
    user: null,
  });

  useEffect(() => {
    let active = true;
    let requestId = 0;
    const client = getSupabaseClient();
    const applyUser = async (user: User | null) => {
      const currentRequest = ++requestId;
      if (!user) {
        if (active) setSession({ isAdmin: false, loading: false, user: null });
        return;
      }

      if (active) setSession({ isAdmin: false, loading: true, user });
      try {
        const isAdmin = await checkAdmin(user.id);
        if (active && currentRequest === requestId) {
          setSession({ isAdmin, loading: false, user: isAdmin ? user : null });
          if (!isAdmin) void client.auth.signOut();
        }
      } catch (error) {
        console.error('[Admin auth] Gagal memverifikasi sesi:', error);
        if (active && currentRequest === requestId) {
          setSession({ isAdmin: false, loading: false, user: null });
          void client.auth.signOut();
        }
      }
    };

    const { data: { subscription } } = client.auth.onAuthStateChange((_event, authSession) => {
      window.setTimeout(() => void applyUser(authSession?.user ?? null), 0);
    });

    return () => {
      active = false;
      requestId += 1;
      subscription.unsubscribe();
    };
  }, []);

  return session;
}
