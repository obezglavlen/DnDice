import { useCallback, useEffect, useRef, useState } from 'react';
import type { GuestSession } from '../shared/contracts.js';
import { api, ApiFailure, errorMessage } from './api.js';
import { ThemePicker, usePersonalPreferences } from './components/ThemePicker.js';
import { LobbyPage } from './pages/LobbyPage.js';
import { CharacterPage } from './pages/CharacterPage.js';
import { RoomPage } from './pages/RoomPage.js';

function permitNavigation() { return window.dispatchEvent(new Event('table:navigate', { cancelable: true })); }
export function App() {
  const [session, setSession] = useState<GuestSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [path, setPath] = useState(window.location.pathname);
  const [inviteToken, setInviteToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('invite') ?? '');
  const [invitations, setInvitations] = useState<Record<string, string>>({});
  const currentPath = useRef(path);
  const preferences = usePersonalPreferences();
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    void api<GuestSession>('/api/session', { signal: controller.signal }).then(setSession).catch(failure => {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiFailure && failure.status === 401) setSession(null);
      else setError(errorMessage(failure));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => {
    if (new URLSearchParams(window.location.hash.slice(1)).has('invite')) window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
    const pop = () => {
      if (permitNavigation()) { currentPath.current = window.location.pathname; setPath(window.location.pathname); }
      else window.history.pushState(null, '', currentPath.current);
    };
    const hash = () => {
      const token = new URLSearchParams(window.location.hash.slice(1)).get('invite');
      if (token !== null && permitNavigation()) { setInviteToken(token); window.history.replaceState(null, '', '/'); currentPath.current = '/'; setPath('/'); }
    };
    window.addEventListener('popstate', pop); window.addEventListener('hashchange', hash);
    return () => { window.removeEventListener('popstate', pop); window.removeEventListener('hashchange', hash); };
  }, []);
  const navigate = useCallback((next: string, inviteUrl?: string) => {
    if (next === currentPath.current || !permitNavigation()) return;
    if (inviteUrl) setInvitations(previous => ({ ...previous, [next]: inviteUrl }));
    window.history.pushState(null, '', next); currentPath.current = next; setPath(next);
  }, []);
  const roomMatch = /^\/rooms\/([^/]+)\/?$/.exec(path);
  const characterMatch = /^\/characters\/([^/]+)\/?$/.exec(path);
  let id = '';
  try { id = decodeURIComponent((roomMatch ?? characterMatch)?.[1] ?? ''); } catch { /* Bad routes are rendered as not found. */ }
  return <div className="app-shell"><a className="skip-link" href="#main-content">Skip to content</a><header className="app-header"><button className="brand" type="button" onClick={() => navigate('/')} aria-label="Table Companion journal"><span className="brand-seal" aria-hidden="true">◇</span><span>Table Companion<small>A place for the story.</small></span></button><div className="header-tools">{session && <span className="guest-name">{session.displayName}</span>}<ThemePicker theme={preferences.theme} onTheme={preferences.setTheme} enabled={preferences.enabled} onAnimation={preferences.setEnabled} reducedMotion={preferences.reducedMotion} /></div></header>
    <div id="main-content" tabIndex={-1}>
    {loading ? <p className="loading" role="status">Opening your table journal…</p> : error ? <div className="page-width error-box" role="alert"><p>{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Retry identity connection</button></div> : !session || path === '/' ? <LobbyPage key={session?.id ?? 'new-guest'} session={session} onSession={setSession} onNavigate={navigate} inviteToken={inviteToken} /> : roomMatch && id ? <RoomPage key={id} roomId={id} session={session} theme={preferences.theme} animationEnabled={preferences.effectiveAnimation} inviteUrl={invitations[path]} onNavigate={navigate} /> : characterMatch && id ? <CharacterPage key={id} characterId={id === 'new' ? undefined : id} onNavigate={navigate} onSaved={character => { if (id === 'new') { const next = `/characters/${encodeURIComponent(character.id)}`; window.history.replaceState(null, '', next); currentPath.current = next; setPath(next); } }} /> : <main className="page-width"><h1>This page is not in the journal.</h1><button type="button" onClick={() => navigate('/')}>Return to journal</button></main>}
    </div>
  </div>;
}
export default App;
