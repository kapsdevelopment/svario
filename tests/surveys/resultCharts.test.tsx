import { act, cleanup, render, screen } from '@testing-library/react';
import { ResponsiveContainer } from 'recharts';
import { afterEach, expect, it, vi } from 'vitest';

import { ChoiceResultView } from '../../src/presentation/admin/results/ResultsPage';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it.each([
  ['bar', '.recharts-bar-rectangle path'],
  ['pie', '.recharts-pie-sector path'],
] as const)('draws the two response counts in a %s chart', async (chartType, selector) => {
  vi.useFakeTimers();
  // Supply fixed dimensions because jsdom has no layout engine.
  render(
    <ResponsiveContainer width={640} height={360}>
      <ChoiceResultView chartType={chartType} colorMode="muted" results={[
        { optionId: 'a', label: 'Ja', count: 3, percentage: 75 },
        { optionId: 'b', label: 'Nei', count: 1, percentage: 25 },
      ]} />
    </ResponsiveContainer>,
  );
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  const chart = screen.getByLabelText('Svarfordeling');
  expect(chart.querySelectorAll(selector)).toHaveLength(2);
});
