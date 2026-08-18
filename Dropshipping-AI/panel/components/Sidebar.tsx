'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useEffect } from 'react';

const NAV = [
  { href: '/dashboard', label: 'Dashboard', icon: '▦' },
  { href: '/shopify-products', label: 'My Products', icon: '◉' },
  { href: '/products', label: 'Viral Tracker', icon: '◈' },
  { href: '/website-builder', label: 'AI Theme Builder', icon: '◧' },
  { href: '/create-ad-videos', label: 'Create Ad Videos', icon: '◑' },
  { href: '/ad-manager', label: 'Ad Manager', icon: '◎' },
  { href: '/social-media', label: 'Social Media', icon: '◈' },
];

export default function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const [alertCount, setAlertCount] = useState(0);

  useEffect(() => {
    fetch('/api/meta/alerts?count=true')
      .then(r => r.json())
      .then(d => setAlertCount(d.count ?? 0))
      .catch(() => {});
  }, [pathname]);

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  }

  return (
    <aside style={{
      position: 'fixed',
      left: 0, top: 0, bottom: 0,
      width: 240,
      background: 'var(--surface)',
      borderRight: '1px solid var(--border)',
      display: 'flex',
      flexDirection: 'column',
      zIndex: 50,
    }}>
      {/* Logo */}
      <div style={{
        padding: '24px 20px',
        borderBottom: '1px solid var(--border)',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
      }}>
        <div style={{
          width: 36, height: 36,
          background: 'linear-gradient(135deg, var(--accent), var(--accent-2))',
          borderRadius: 8,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 18,
          fontWeight: 800,
          color: '#fff',
        }}>D</div>
        <div>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Dropship</div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>AI Panel</div>
        </div>
      </div>

      {/* Nav */}
      <nav style={{ flex: 1, padding: '16px 12px' }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', padding: '0 8px 8px', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
          Menu
        </div>
        {NAV.map(item => {
          const active = pathname === item.href || pathname.startsWith(item.href + '/');
          return (
            <Link key={item.href} href={item.href} style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 12px',
              borderRadius: 8,
              marginBottom: 2,
              textDecoration: 'none',
              fontSize: 14,
              fontWeight: active ? 600 : 400,
              color: active ? '#fff' : 'var(--text-muted)',
              background: active ? 'rgba(124,106,247,0.15)' : 'transparent',
              borderLeft: active ? '2px solid var(--accent)' : '2px solid transparent',
              transition: 'all 0.15s',
            }}>
              <span style={{ fontSize: 16 }}>{item.icon}</span>
              {item.label}
              {item.href === '/ad-manager' && alertCount > 0 && (
                <span style={{
                  marginLeft: 'auto',
                  background: 'var(--danger)',
                  color: '#fff',
                  borderRadius: 20,
                  fontSize: 9,
                  fontWeight: 700,
                  padding: '1px 6px',
                  lineHeight: 1.6,
                  minWidth: 16,
                  textAlign: 'center',
                }}>
                  {alertCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* Bottom */}
      <div style={{ padding: '12px', borderTop: '1px solid var(--border)' }}>
        <Link href="/settings" style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '10px 12px',
          borderRadius: 8,
          textDecoration: 'none',
          fontSize: 14,
          color: pathname === '/settings' ? '#fff' : 'var(--text-muted)',
          background: pathname === '/settings' ? 'rgba(124,106,247,0.15)' : 'transparent',
          marginBottom: 4,
        }}>
          <span style={{ fontSize: 16 }}>⚙</span> Settings
        </Link>
        <button onClick={logout} style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '10px 12px',
          borderRadius: 8,
          border: 'none',
          background: 'transparent',
          fontSize: 14,
          color: 'var(--text-muted)',
          cursor: 'pointer',
          textAlign: 'left',
        }}>
          <span style={{ fontSize: 16 }}>↩</span> Logout
        </button>
      </div>
    </aside>
  );
}
