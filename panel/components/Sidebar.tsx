'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useEffect } from 'react';
import { useTheme } from '@/lib/theme';
import { useTranslation } from '@/lib/i18n';
import {
  LayoutDashboard, Package, TrendingUp, Search,
  Store, Video, Megaphone, Share2,
  Settings, LogOut, Users, ChevronLeft, ChevronRight,
  Clapperboard, Warehouse, KeyRound, ImageIcon, Moon, Cloud,
} from 'lucide-react';

interface NavItem {
  href: string;
  labelKey: string;
  icon: React.ReactNode;
  section: string;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', labelKey: 'nav.dashboard', icon: <LayoutDashboard size={20} />, section: 'dashboard' },
  { href: '/shopify-products', labelKey: 'nav.myProducts', icon: <Package size={20} />, section: 'shopify-products' },
  { href: '/products', labelKey: 'nav.viralTracker', icon: <TrendingUp size={20} />, section: 'products' },
  { href: '/niche-scraper', labelKey: 'nav.nicheScraper', icon: <Search size={20} />, section: 'niche-scraper' },
  /* Same permission section as the manual scraper — whoever may run a
     scrape may read the overnight results of one. */
  { href: '/niche-auto', labelKey: 'nav.nicheAuto', icon: <Moon size={20} />, section: 'niche-scraper' },
  /* The pool is what the scraper is FOR, so it sits directly under it
     and shares its permission section — a saved product carries the same
     research data the scrape produced. */
  { href: '/product-pool', labelKey: 'nav.productPool', icon: <Warehouse size={20} />, section: 'niche-scraper' },
  { href: '/store-builder', labelKey: 'nav.storeBuilder', icon: <Store size={20} />, section: 'store-builder' },
  { href: '/create-ad-videos', labelKey: 'nav.createAdVideos', icon: <Video size={20} />, section: 'create-ad-videos' },
  { href: '/ad-image-generator', labelKey: 'nav.adImageGenerator', icon: <ImageIcon size={20} />, section: 'ad-image-generator' },
  { href: '/cloudinary-library', labelKey: 'nav.cloudinaryLibrary', icon: <Cloud size={20} />, section: 'cloudinary-library' },
  { href: '/ad-manager', labelKey: 'nav.adManager', icon: <Megaphone size={20} />, section: 'ad-manager' },
  { href: '/social-media', labelKey: 'nav.socialMedia', icon: <Share2 size={20} />, section: 'social-media' },
];

const ADMIN_NAV: NavItem[] = [
  { href: '/admin/users',           labelKey: 'nav.users',          icon: <Users size={20} />,    section: 'admin', adminOnly: true },
  { href: '/admin/api-connections', labelKey: 'nav.apiConnections', icon: <KeyRound size={20} />, section: 'admin', adminOnly: true },
];

const PREPLARGE_NAV: NavItem[] = [
  { href: '/preplarge/video-generator', labelKey: 'nav.preplargeVideo', icon: <Clapperboard size={20} />, section: 'preplarge' },
  { href: '/preplarge/post-generator', labelKey: 'nav.preplargePost', icon: <ImageIcon size={20} />, section: 'preplarge' },
];

export default function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { theme } = useTheme();
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);
  const [userRole, setUserRole] = useState<string>('customer');
  const [permissions, setPermissions] = useState<string[]>([]);
  const [alertCount, setAlertCount] = useState(0);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const applyViewportMode = () => setCollapsed(media.matches);
    applyViewportMode();
    media.addEventListener('change', applyViewportMode);
    return () => media.removeEventListener('change', applyViewportMode);
  }, []);

  useEffect(() => {
    fetch('/api/auth/me')
      .then(r => r.json())
      .then(d => {
        if (d.user) {
          setUserRole(d.user.role);
          setPermissions(d.permissions || []);
        }
      })
      .catch(() => {});
  }, []);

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

  const isAdmin = userRole === 'admin';

  const visibleItems = NAV_ITEMS.filter(item => {
    if (isAdmin) return true;
    return permissions.includes(item.section);
  });

  const adminItems = isAdmin ? ADMIN_NAV : [];
  const preplargeItems = isAdmin || permissions.includes('preplarge') ? PREPLARGE_NAV : [];

  return (
    <aside
      className="dashboard-sidebar fixed left-0 top-0 bottom-0 flex flex-col z-50 transition-all duration-200"
      style={{
        width: collapsed ? 64 : 240,
        background: 'var(--sidebar-bg)',
        borderRight: '1px solid var(--border)',
      }}
    >
      {/* Logo */}
      <div
        className="flex items-center gap-3 border-b"
        style={{
          padding: collapsed ? '20px 16px' : '20px',
          borderColor: 'var(--border)',
          minHeight: 72,
        }}
      >
        <img
          src={theme === 'dark' ? '/sellora-white.png' : '/sellora-black.png'}
          alt="Sellora"
          style={{ width: collapsed ? 32 : 36, height: collapsed ? 32 : 36, flexShrink: 0 }}
        />
        {!collapsed && (
          <span className="font-semibold text-[15px]" style={{ color: 'var(--text)' }}>
            Sellora
          </span>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-3 px-2">
        {!collapsed && (
          <div
            className="text-[11px] font-semibold uppercase tracking-wider px-3 pb-2"
            style={{ color: 'var(--text-muted)' }}
          >
            {t('nav.menu')}
          </div>
        )}

        {visibleItems.map(item => {
          const active = pathname === item.href || pathname.startsWith(item.href + '/');
          return (
            <Link
              key={item.href}
              href={item.href}
              className="flex items-center gap-2.5 rounded-lg mb-0.5 no-underline transition-all duration-150"
              style={{
                padding: collapsed ? '10px 0' : '9px 12px',
                justifyContent: collapsed ? 'center' : 'flex-start',
                color: active ? 'var(--accent)' : 'var(--text-muted)',
                background: active ? 'var(--sidebar-active)' : 'transparent',
                fontWeight: active ? 600 : 400,
                fontSize: 14,
              }}
              title={collapsed ? t(item.labelKey) : undefined}
            >
              <span className="flex-shrink-0" style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }}>
                {item.icon}
              </span>
              {!collapsed && (
                <>
                  <span>{t(item.labelKey)}</span>
                  {item.href === '/ad-manager' && alertCount > 0 && (
                    <span
                      className="ml-auto text-[9px] font-bold text-white rounded-full min-w-[18px] text-center"
                      style={{
                        background: 'var(--danger)',
                        padding: '1px 6px',
                        lineHeight: '16px',
                      }}
                    >
                      {alertCount}
                    </span>
                  )}
                </>
              )}
            </Link>
          );
        })}

        {adminItems.length > 0 && (
          <>
            {!collapsed && (
              <div
                className="text-[11px] font-semibold uppercase tracking-wider px-3 pt-4 pb-2"
                style={{ color: 'var(--text-muted)' }}
              >
                {t('nav.admin')}
              </div>
            )}
            {collapsed && <div className="my-3 mx-2 border-t" style={{ borderColor: 'var(--border)' }} />}
            {adminItems.map(item => {
              const active = pathname === item.href || pathname.startsWith(item.href + '/');
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex items-center gap-2.5 rounded-lg mb-0.5 no-underline transition-all duration-150"
                  style={{
                    padding: collapsed ? '10px 0' : '9px 12px',
                    justifyContent: collapsed ? 'center' : 'flex-start',
                    color: active ? 'var(--accent)' : 'var(--text-muted)',
                    background: active ? 'var(--sidebar-active)' : 'transparent',
                    fontWeight: active ? 600 : 400,
                    fontSize: 14,
                  }}
                  title={collapsed ? t(item.labelKey) : undefined}
                >
                  <span className="flex-shrink-0">{item.icon}</span>
                  {!collapsed && <span>{t(item.labelKey)}</span>}
                </Link>
              );
            })}
          </>
        )}

        {preplargeItems.length > 0 && (
          <>
            {!collapsed && (
              <div
                className="text-[11px] font-semibold uppercase tracking-wider px-3 pt-4 pb-2"
                style={{ color: 'var(--text-muted)' }}
              >
                {t('nav.preplarge')}
              </div>
            )}
            {collapsed && <div className="my-3 mx-2 border-t" style={{ borderColor: 'var(--border)' }} />}
            {preplargeItems.map(item => {
              const active = pathname === item.href || pathname.startsWith(item.href + '/');
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex items-center gap-2.5 rounded-lg mb-0.5 no-underline transition-all duration-150"
                  style={{
                    padding: collapsed ? '10px 0' : '9px 12px',
                    justifyContent: collapsed ? 'center' : 'flex-start',
                    color: active ? 'var(--accent)' : 'var(--text-muted)',
                    background: active ? 'var(--sidebar-active)' : 'transparent',
                    fontWeight: active ? 600 : 400,
                    fontSize: 14,
                  }}
                  title={collapsed ? t(item.labelKey) : undefined}
                >
                  <span className="flex-shrink-0">{item.icon}</span>
                  {!collapsed && <span>{t(item.labelKey)}</span>}
                </Link>
              );
            })}
          </>
        )}
      </nav>

      {/* Bottom */}
      <div className="border-t p-2" style={{ borderColor: 'var(--border)' }}>
        <Link
          href="/settings"
          className="flex items-center gap-2.5 rounded-lg no-underline transition-all duration-150"
          style={{
            padding: collapsed ? '10px 0' : '9px 12px',
            justifyContent: collapsed ? 'center' : 'flex-start',
            color: pathname === '/settings' ? 'var(--accent)' : 'var(--text-muted)',
            background: pathname === '/settings' ? 'var(--sidebar-active)' : 'transparent',
            fontSize: 14,
          }}
          title={collapsed ? t('nav.settings') : undefined}
        >
          <Settings size={20} />
          {!collapsed && <span>{t('nav.settings')}</span>}
        </Link>

        <button
          onClick={logout}
          className="w-full flex items-center gap-2.5 rounded-lg border-none cursor-pointer transition-all duration-150"
          style={{
            padding: collapsed ? '10px 0' : '9px 12px',
            justifyContent: collapsed ? 'center' : 'flex-start',
            background: 'transparent',
            color: 'var(--text-muted)',
            fontSize: 14,
          }}
          title={collapsed ? t('nav.logout') : undefined}
        >
          <LogOut size={20} />
          {!collapsed && <span>{t('nav.logout')}</span>}
        </button>

        {/* Collapse toggle */}
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="w-full flex items-center justify-center rounded-lg border-none cursor-pointer mt-1 transition-all duration-150"
          style={{
            padding: '8px',
            background: 'transparent',
            color: 'var(--text-muted)',
          }}
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>
    </aside>
  );
}
