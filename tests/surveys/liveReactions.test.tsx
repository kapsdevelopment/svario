import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { maxReactionBatch, reactionBurst } from '../../src/domain/live/liveReactions';
import { LiveReactionStream } from '../../src/presentation/admin/live/LiveReactionStream';
import { LiveReactionPicker } from '../../src/presentation/public/live/LiveReactionPicker';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../../src/data/supabase/client', () => ({ publicSupabase: { rpc }, supabase: null }));

const props = { sessionId: 'room', step: 2, voterKey: 'voter', reactionKey: 'enabled' };
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('only sends taps on the selected emoji and drops queued taps on a slide change', async () => {
  vi.useFakeTimers();
  rpc.mockResolvedValue({ data: true, error: null });
  const view = render(<LiveReactionPicker {...props} />);
  expect(screen.getByRole('button', { name: 'Send reaksjon: Tommel opp' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Velg Hjerte' }));
  await tick(200);
  expect(rpc).not.toHaveBeenCalled();
  const heart = screen.getByRole('button', { name: 'Send reaksjon: Hjerte' });
  fireEvent.click(heart);
  fireEvent.click(heart);
  await tick(100);
  expect(rpc).toHaveBeenCalledWith('send_live_survey_reactions', {
    p_session_id: 'room', p_step: 2, p_voter_key: 'voter', p_reaction_key: 'enabled',
    p_reactions: ['heart', 'heart'],
  });
  fireEvent.keyDown(heart, { key: 'ArrowRight' });
  const like = screen.getByRole('button', { name: 'Send reaksjon: Tommel opp' });
  expect(document.activeElement).toBe(like);
  fireEvent.click(like);
  view.unmount();
  await tick(2000);
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('keeps a single request in flight and bounds the next batch on a slow connection', async () => {
  vi.useFakeTimers();
  let complete!: () => void;
  rpc.mockImplementationOnce(() => new Promise(resolve => {
    complete = () => resolve({ data: true, error: null });
  })).mockResolvedValue({ data: true, error: null });
  render(<LiveReactionPicker {...props} />);
  const button = screen.getByRole('button', { name: 'Send reaksjon: Tommel opp' });
  fireEvent.click(button);
  await tick(110);
  for (let i = 0; i < 25; i++) fireEvent.click(button);
  await tick(2000);
  expect(rpc).toHaveBeenCalledTimes(1);
  complete();
  await tick(200);
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc.mock.calls[1][1].p_reactions).toEqual(Array(maxReactionBatch).fill('like'));
});

it('keeps every new reaction, including large bursts, and ignores falling totals', () => {
  expect(reactionBurst({ like: 5, clap: 7 }, { like: 405, heart: 200, clap: 1 })).toEqual([
    { emoji: '❤️', count: 200 }, { emoji: '👍', count: 400 },
  ]);
});

function mockProjector() {
  const context = {
    clearRect: vi.fn(), setTransform: vi.fn(), fillText: vi.fn(), drawImage: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(performance, 'now').mockReturnValue(0);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const request = vi.fn();
  vi.stubGlobal('requestAnimationFrame', request.mockReturnValue(1));
  const cancel = vi.fn();
  vi.stubGlobal('cancelAnimationFrame', cancel);
  return { ...context, request, cancel, draw: (time: number) => request.mock.lastCall![0](time) };
}

it('renders all simultaneous reactions in one frame and stops when the last one expires', () => {
  const projector = mockProjector();
  const view = render(<LiveReactionStream counts={{}} />);
  view.rerender(<LiveReactionStream counts={{ like: 400, heart: 200 }} />);
  view.rerender(<LiveReactionStream counts={{ like: 401, heart: 200 }} />);
  expect(projector.request).toHaveBeenCalledTimes(1);
  projector.draw(800);
  expect(projector.drawImage).toHaveBeenCalledTimes(601);
  expect(projector.fillText).toHaveBeenCalledTimes(2);
  projector.draw(4000);
  expect(projector.drawImage).toHaveBeenCalledTimes(601);
  expect(projector.request).toHaveBeenCalledTimes(2);
});

it('never replays the initial totals, unchanged polls or reactions from another slide', () => {
  const projector = mockProjector();
  const view = render(<LiveReactionStream key="first" counts={{ like: 8 }} />);
  expect(projector.request).not.toHaveBeenCalled();
  view.rerender(<LiveReactionStream key="first" counts={{ like: 10 }} />);
  view.rerender(<LiveReactionStream key="first" counts={{ like: 10 }} />);
  projector.draw(800);
  expect(projector.drawImage).toHaveBeenCalledTimes(2);
  view.rerender(<LiveReactionStream key="next" counts={{ heart: 3 }} />);
  expect(projector.cancel).toHaveBeenCalledTimes(1);
  expect(projector.request).toHaveBeenCalledTimes(2);
});
