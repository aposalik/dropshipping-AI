'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Sidebar from '@/components/Sidebar';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    fetch('/api/auth/me')
      .then(r => {
        if (!r.ok) router.push('/login');
        else setChecking(false);
      })
      .catch(() => router.push('/login'));
  }, [router]);

  if (checking) {
    return (
      <div
        className="flex items-center justify-center"
        style={{ minHeight: '100vh', background: 'var(--bg)' }}
      >
        <div
          className="w-8 h-8 rounded-full border-2 animate-spin"
          style={{
            borderColor: 'var(--border)',
            borderTopColor: 'var(--accent)',
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex" style={{ minHeight: '100vh' }}>
      <Sidebar />
      <main
        className="flex-1 transition-all duration-200"
        style={{
          marginLeft: 240,
          minHeight: '100vh',
          overflow: 'auto',
        }}
      >
        {children}
      </main>
    </div>
  );
}
