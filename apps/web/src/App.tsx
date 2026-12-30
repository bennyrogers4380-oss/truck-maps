import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RouteResultSet } from '@check/types';
import { MapView } from './map/MapView';
import type { Theme } from './map/style';
import { ProfileForm } from './profile/ProfileForm';
import { loadProfile, saveProfile, type StoredProfile } from './profile/profile';
import { RouteList, StatusBadge, canStart, effectiveStatus } from './routes/RouteList';
import { demoRequested, loadDemoRoutes, routingConnected } from './routes/source';
import { BeforeYouDrive } from './nav/BeforeYouDrive';
import { DISCLAIMER, SIGNS_OVERRIDE } from './wording';

type Tab = 'map' | 'routes' | 'vehicle';
const THEME_KEY = 'truckmaps.theme';

function initialTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === 'day' ? 'day' : 'night'; // night is the default
  } catch {
    return 'night';
  }
}

export function App() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [stored, setStored] = useState<StoredProfile>(loadProfile);
  const [tab, setTab] = useState<Tab>(() => (loadProfile().confirmed ? 'routes' : 'vehicle'));
  const [set, setSet] = useState<RouteResultSet | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [navId, setNavId] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'night' ? '#0b0f14' : '#f4f5f2');
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* ignore */ }
  }, [theme]);

  useEffect(() => {
    if (!demoRequested()) return;
    setLoading(true);
    loadDemoRoutes().then((s) => { setSet(s); setLoading(false); }, () => setLoading(false));
  }, []);

  // A changed vehicle profile makes old results stale: drop them so an old verdict is never shown as current.
  const onSaveProfile = useCallback((s: StoredProfile) => {
    setStored(saveProfile(s));
    if (!demoRequested()) setSet(null);
    setSelectedId(null);
    setNavId(null);
  }, []);

  const routeById = useCallback((id: string | null) => set?.routes.find((r) => r.id === id) ?? null, [set]);
  const confirmRoute = routeById(confirmId);
  const navRoute = routeById(navId);
  // While navigating, the map shows only the route being driven.
  const mapSet = useMemo(() => (navRoute && set ? { ...set, routes: [navRoute] } : set), [navRoute, set]);

  // Desktop keyboard shortcuts (ignored while typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (e.key === 'r' || e.key === 'R') setTab('routes');
      else if (e.key === 'v' || e.key === 'V') setTab('vehicle');
      else if (e.key === 'm' || e.key === 'M') setTab('map');
      else if (e.key === 'n' || e.key === 'N') setTheme((x) => (x === 'night' ? 'day' : 'night'));
      else if (e.key === 'Escape') setConfirmId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const emptyText = useMemo(
    () =>
      routingConnected()
        ? 'Enter a start and destination to find routes.'
        : 'The routing service is not connected yet. Checked routes will appear here once it is.',
    [],
  );

  const tabs: { id: Tab; label: string; key: string }[] = [
    { id: 'map', label: 'Map', key: 'M' },
    { id: 'routes', label: 'Routes', key: 'R' },
    { id: 'vehicle', label: 'Vehicle', key: 'V' },
  ];

  return (
    <div className={`app tab-${tab} ${navRoute ? 'navigating' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <img className="logo" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />
          <span className="brand-text">
            <span className="name">Truck Maps</span>
            <span className="pill" title={DISCLAIMER}>Prototype</span>
          </span>
        </div>
        {!stored.confirmed && (
          <button type="button" className="chip warn" onClick={() => setTab('vehicle')}>Check vehicle</button>
        )}
        <button type="button" className="btn icon-btn" aria-label={`Switch to ${theme === 'night' ? 'day' : 'night'} theme (N)`}
          onClick={() => setTheme(theme === 'night' ? 'day' : 'night')}>
          {theme === 'night' ? 'Day' : 'Night'}
        </button>
      </header>

      <nav className="tabs" aria-label="Sections">
        {tabs.map((t) => (
          <button type="button" key={t.id} className={`tab tab-btn-${t.id} ${tab === t.id ? 'on' : ''}`}
            aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
            {t.label}
            <kbd className="kbd" aria-hidden="true">{t.key}</kbd>
          </button>
        ))}
      </nav>

      <aside className="panel" aria-label={tab === 'vehicle' ? 'Vehicle' : 'Routes'}>
        {tab === 'vehicle' ? (
          <ProfileForm stored={stored} onSave={onSaveProfile} />
        ) : (
          <section>
            <h2>Routes</h2>
            <div className="trip">
              <label>From<input type="text" disabled={!routingConnected()} placeholder={routingConnected() ? 'Start' : 'Not connected yet'} /></label>
              <label>To<input type="text" disabled={!routingConnected()} placeholder={routingConnected() ? 'Destination' : 'Not connected yet'} /></label>
            </div>
            <RouteList set={set} loading={loading} emptyText={emptyText} selectedId={selectedId}
              onSelect={(id) => setSelectedId(id === selectedId ? null : id)}
              onStart={(id) => { if (set && routeById(id) && canStart(set, routeById(id)!)) setConfirmId(id); }} />
          </section>
        )}
        <footer className="panel-foot">{SIGNS_OVERRIDE} {DISCLAIMER}</footer>
      </aside>

      <main className="mapcol">
        <MapView theme={theme} set={mapSet} selectedId={navId ?? selectedId} onSelect={(id) => { setSelectedId(id); setTab((t) => (t === 'vehicle' ? 'routes' : t)); }} />
        {navRoute && set && (
          <div className="navbar" role="status">
            <div className="nav-main">
              <strong>{navRoute.label}</strong>
              <StatusBadge status={effectiveStatus(set, navRoute)} />
              <span className="nav-note">Turn-by-turn guidance is not built yet. {SIGNS_OVERRIDE}</span>
            </div>
            <button type="button" className="btn big" onClick={() => setNavId(null)}>End</button>
          </div>
        )}
      </main>

      {confirmRoute && set && (
        <BeforeYouDrive route={confirmRoute} status={effectiveStatus(set, confirmRoute)} profileConfirmed={stored.confirmed}
          onBack={() => setConfirmId(null)}
          onStart={() => {
            // Re-check the guard at the moment of starting (SPEC rule 3).
            if (canStart(set, confirmRoute) && stored.confirmed) { setNavId(confirmRoute.id); setTab('map'); }
            setConfirmId(null);
          }} />
      )}
    </div>
  );
}
