/**
 * Tidtagarens val som hör till webbläsaren (sparas i localStorage).
 * Visa skylten litet i tidtagningen: standard på (Hampus 2026-12-10).
 */
const KEY = 'skylt.iTidtagningen';

class Prefs {
  displayInTiming = $state(localStorage.getItem(KEY) !== 'nej');
  setDisplayInTiming(on: boolean): void {
    this.displayInTiming = on;
    localStorage.setItem(KEY, on ? 'ja' : 'nej');
  }
}

export const prefs = new Prefs();
