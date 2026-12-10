import { describe, expect, it, vi } from 'vitest';
import { App, type ServerMessage } from '../src/index.js';
import { DisplayFeed, MOTION_FLIP_MS } from '../src/display-feed.js';

type Display = Extract<ServerMessage, { type: 'display' }>;

describe('DisplayFeed', () => {
  it('egen text, testtext och släckt; skickar bara ändringar', () => {
    const sent: Display[] = [];
    const feed = new DisplayFeed(new App(null), undefined, m => sent.push(m as Display));
    try {
      feed.setMode({ ...feed.mode(), mode: 'text', text: ['Välkomna', 'Klubbslalom'] });
      feed.push();
      feed.push();
      expect(sent).toHaveLength(1);
      expect(sent[0]!.lines[0]).toContain('Välkomna');
      expect(sent[0]!.test).toBe(false);

      feed.showTest(['En mycket lång testrad som inte får plats på skylten', 'B'], undefined);
      feed.push();
      expect(sent.at(-1)!.test).toBe(true);
      expect(sent.at(-1)!.lines[0].trimEnd().length).toBeLessThanOrEqual(24);

      feed.showTest(null, 'alla');
      expect((feed.message() as Display).pattern).toBe('alla');

      // Byte av läge avbryter testtexten.
      feed.setMode({ ...feed.mode(), mode: 'slackt' });
      const m = feed.message() as Display;
      expect(m.test).toBe(false);
      expect(m.lines.join('').trim()).toBe('');
      feed.push(true); feed.push(true);
      expect(sent.at(-1)).toEqual(sent.at(-2));
    } finally { feed.close(); }
  });

  it('motionering vänder alla punkter tänd/släckt tills tiden gått ut eller den stoppas', () => {
    vi.useFakeTimers();
    const feed = new DisplayFeed(new App(null), undefined, () => {});
    try {
      feed.startMotion(1);
      const a = feed.message() as Display;
      expect(a.pattern).toBe('alla');
      expect(a.motionUntilMs).toBeGreaterThan(Date.now());
      vi.advanceTimersByTime(MOTION_FLIP_MS);
      const b = feed.message() as Display;
      expect(b.pattern).toBeUndefined();
      expect(b.motionUntilMs).toBe(a.motionUntilMs);
      vi.advanceTimersByTime(60_000);
      expect((feed.message() as Display).motionUntilMs).toBeUndefined();
      feed.startMotion(5);
      feed.startMotion(null);
      expect((feed.message() as Display).motionUntilMs).toBeUndefined();
    } finally { feed.close(); vi.useRealTimers(); }
  });
});
