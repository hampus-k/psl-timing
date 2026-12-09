import { describe, expect, it } from 'vitest';
import { App, type ServerMessage } from '../src/index.js';
import { DisplayFeed } from '../src/display-feed.js';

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
});
