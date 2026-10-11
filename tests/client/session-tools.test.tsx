// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NotesPanel } from '../../src/client/components/NotesPanel.js';
import { InitiativePanel } from '../../src/client/components/InitiativePanel.js';
import { LobbyPage } from '../../src/client/pages/LobbyPage.js';
import { ThemePicker } from '../../src/client/components/ThemePicker.js';
import { App } from '../../src/client/App.js';
it('restores the guest identity and removes an invitation fragment while retaining its join token', async () => {
  window.history.replaceState(null, '', '/#invite=keep-this-token');
  vi.stubGlobal('fetch', vi.fn().mockImplementation((path: string) => Promise.resolve(new Response(JSON.stringify(path === '/api/session' ? { id: 'me', displayName: 'Mira' } : [])))));
  render(<App />);
  await waitFor(() => expect(screen.getByTestId('display-name')).toHaveValue('Mira'));
  expect(screen.getByTestId('join-token')).toHaveValue('keep-this-token');
  expect(window.location.hash).toBe('');
});
it('makes reduced motion an absolute animation ceiling while allowing a personal theme', () => {
  const theme = vi.fn(); const animation = vi.fn();
  render(<ThemePicker theme="parchment" onTheme={theme} enabled reducedMotion onAnimation={animation} />);
  const toggle = screen.getByLabelText('3D dice animation');
  expect(toggle).not.toBeChecked(); expect(toggle).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Personal theme'), { target: { value: 'obsidian' } });
  expect(theme).toHaveBeenCalledWith('obsidian');
});
it('creates a real room from the journal and navigates to its native room path', async () => {
  const created = { snapshot: { room: { id: 'new-room', title: 'Thursday table' } }, inviteUrl: '/#invite=secret' };
  const fetcher = vi.fn().mockImplementation((path: string) => Promise.resolve(new Response(JSON.stringify(path === '/api/rooms' && fetcher.mock.calls.at(-1)?.[1]?.method === 'POST' ? created : []))));
  vi.stubGlobal('fetch', fetcher);
  const navigate = vi.fn();
  render(<LobbyPage session={{ id: 'gm', displayName: 'Keeper' }} onSession={vi.fn()} onNavigate={navigate} />);
  fireEvent.change(screen.getByLabelText('Room title'), { target: { value: 'Thursday table' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create room' }));
  await screen.findByRole('button', { name: 'Create room' });
  expect(fetcher).toHaveBeenCalledWith('/api/rooms', expect.objectContaining({ method: 'POST', body: JSON.stringify({ title: 'Thursday table' }) }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith('/rooms/new-room', '/#invite=secret'));
});
const encounter = { entries: [{ id: 'one', name: 'Mira', initiative: 16 }], activeId: null, round: 0, version: 5 };
it('lets the GM start initiative with the current version and gives players no mutation controls', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...encounter, activeId: 'one', round: 1, version: 6 })));
  vi.stubGlobal('fetch', fetcher);
  const saved = vi.fn();
  const view = render(<InitiativePanel roomId="r" initiative={encounter} isGM onSaved={saved} />);
  fireEvent.click(screen.getByRole('button', { name: 'Start encounter' }));
  await screen.findByRole('button', { name: 'Start encounter' });
  expect(fetcher).toHaveBeenCalledWith('/api/rooms/r/initiative', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ version: 5, action: { type: 'start' } }) }));
  view.rerender(<InitiativePanel roomId="r" initiative={encounter} isGM={false} onSaved={saved} />);
  expect(screen.queryByRole('button', { name: 'Start encounter' })).not.toBeInTheDocument();
  expect(screen.getByText('Mira')).toBeInTheDocument();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('protects an unsaved note when navigating and keeps it on incoming shared revisions', () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const view = render(<NotesPanel roomId="r" privateNote={{ text: '', version: 1 }} sharedNote={{ text: 'Original', version: 1 }} isGM />);
  fireEvent.change(screen.getByLabelText('Shared session note'), { target: { value: 'My unsaved draft' } });
  const navigation = new Event('table:navigate', { cancelable: true });
  expect(window.dispatchEvent(navigation)).toBe(false);
  expect(confirm).toHaveBeenCalled();
  view.rerender(<NotesPanel roomId="r" privateNote={{ text: '', version: 1 }} sharedNote={{ text: 'Other tab', version: 2 }} isGM />);
  expect(screen.getByLabelText('Shared session note')).toHaveValue('My unsaved draft');
  expect(screen.getByText(/Your draft is kept/)).toBeInTheDocument();
  confirm.mockRestore();
});
it('keeps an unsaved private draft after a stale save and makes the shared note readonly for players', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 'STALE_VERSION', message: 'stale' }), { status: 409 }));
  vi.stubGlobal('fetch', fetcher);
  render(<NotesPanel roomId="r" privateNote={{ text: 'Remember the gate', version: 2 }} sharedNote={{ text: 'Meet at dawn', version: 4 }} isGM={false} />);
  const draft = screen.getByLabelText('Private note');
  fireEvent.change(draft, { target: { value: 'Do not open the gate' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save private note' }));
  await screen.findByText(/Your draft is kept/);
  expect(draft).toHaveValue('Do not open the gate');
  expect(screen.getByLabelText('Shared session note')).toHaveAttribute('readonly');
  expect(screen.queryByRole('button', { name: 'Save shared note' })).not.toBeInTheDocument();
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ text: 'Do not open the gate', version: 2 });
});
