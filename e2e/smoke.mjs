// Browser smoke tests. Builds are served with the production headers from
// vercel.json (so a Content Security Policy mistake fails here, not for
// testers), and Chromium plays synthetic singing into the page as the mic.
//
//   npm run build && npm run build:mock && npm run test:e2e
//
// CHROMIUM_PATH can point at a browser you already have; otherwise Playwright's own is used.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serveDist } from '../scripts/dist-server.mjs';
import { makeClips } from './audio.mjs';

const clips = makeClips(mkdtempSync(join(tmpdir(), 'belto-clips-')));
const prod = await serveDist({ dir: 'dist' });
const mock = await serveDist({ dir: 'dist-mock' });

const lessonIds = ['core', 'expansion']
  .flatMap((f) => [...readFileSync(new URL(`../src/content/${f}.ts`, import.meta.url), 'utf8').matchAll(/lesson\('([a-z0-9-]+)'/g)].map((m) => m[1]));

const results = [];
async function test(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ok   ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`  FAIL ${name}\n       ${String(err.message ?? err).split('\n').join('\n       ')}`);
  }
}

/** A fresh browser that hears `clip` as its microphone. */
async function session(clip, { userAgent, base = prod, theme, extra = {}, micAllowed = true, clipboard = false } = {}) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: [...(micAllowed ? ['--use-fake-ui-for-media-stream'] : []), '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${clips[clip]}`, '--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, permissions: [...(micAllowed ? ['microphone'] : []), ...(clipboard ? ['clipboard-read', 'clipboard-write'] : [])], userAgent, acceptDownloads: true });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`error: ${e.message}`));
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' || /Content Security Policy|Refused to/i.test(t)) problems.push(`console: ${t}`);
  });
  await page.addInitScript(
    ({ ids, theme, extra }) => {
      const lessons = Object.fromEntries(ids.map((id) => [id, { completedAt: 1, best: 80, plays: 1 }]));
      const state = { name: 'Tester', onboarded: true, range: { low: 48, high: 72 }, lessons, sound: false, theme: theme ?? 'dark', ...extra };
      if (!localStorage.getItem('belto-progress')) localStorage.setItem('belto-progress', JSON.stringify({ state, version: 2 }));
    },
    { ids: lessonIds, theme, extra },
  );
  return { browser, page, problems, base: base.url };
}

const body = (page) => page.locator('body').innerText();
async function waitForText(page, re, ms = 30000) {
  const end = Date.now() + ms;
  let text = '';
  while (Date.now() < end) {
    text = await body(page);
    const m = re.exec(text);
    if (m) return m;
    await page.waitForTimeout(300);
  }
  throw new Error(`Never saw ${re} within ${ms / 1000}s. Page said:\n${text.slice(0, 500)}`);
}
/** Groups the oscillators by when they start: the distinct start times, how many oscillators start at each, and the lowest pitch at each. */
function startsOf(osc) {
  const key = (o) => o.when.toFixed(3);
  const starts = [...new Set(osc.map(key))].sort((a, b) => Number(a) - Number(b));
  return {
    starts: starts.map(Number),
    counts: starts.map((k) => osc.filter((o) => key(o) === k).length),
    lowest: starts.map((k) => Math.min(...osc.filter((o) => key(o) === k).map((o) => o.hz))),
  };
}
const letsGo = (page) => page.getByRole('button', { name: /let.s do it/i }).first().click({ timeout: 10000 });

console.log('Belto smoke tests');

await test('production headers are set', async () => {
  const res = await fetch(`${prod.url}/privacy`);
  const h = res.headers;
  assert.match(h.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.match(h.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  assert.match(h.get('permissions-policy') ?? '', /microphone=\(self\)/);
  assert.equal(h.get('x-content-type-options'), 'nosniff');
  assert.match(h.get('referrer-policy') ?? '', /strict-origin/);
  assert.match(h.get('strict-transport-security') ?? '', /max-age=/);
  const assets = await fetch(`${prod.url}/theme-init.js`);
  assert.match(assets.headers.get('content-type') ?? '', /javascript/);
});

await test('pages load under the Content Security Policy with no errors', async () => {
  const { browser, page, problems, base } = await session('quiet');
  for (const path of ['/welcome', '/privacy', '/terms', '/home', '/path', '/practice', '/profile', '/friends', '/shop']) {
    await page.goto(base + path);
    await page.waitForLoadState('networkidle');
    assert.ok((await body(page)).length > 40, `${path} rendered`);
  }
  await browser.close();
  assert.deepEqual(problems, []);
});

await test('a held note is graded (steady voice on the home note)', async () => {
  const { browser, page, problems, base } = await session('steady');
  await page.goto(`${base}/lesson/pitch-1`);
  await letsGo(page);
  const [, label] = await waitForText(page, /(Perfect run|Great singing|Nice work|Every note counts)!?\s+(\d+)%/, 25000).then((m) => [m, Number(m[2])]);
  assert.ok(label >= 90, `expected a high score, got ${label}%`);
  await browser.close();
  assert.deepEqual(problems, []);
});

await test('a swell is graded on volume shape', async () => {
  const { browser, page, problems, base } = await session('swell');
  await page.goto(`${base}/lesson/sustain-4`);
  await letsGo(page);
  const m = await waitForText(page, /Volume shape\s*\d*[\s\S]*?volume shape (\d+)%|Pitch held (\d+)% . volume shape (\d+)%/i, 30000);
  const shape = Number(m[3] ?? m[1]);
  assert.ok(shape >= 85, `expected a good volume shape, got ${shape}%`);
  await browser.close();
  assert.deepEqual(problems, []);
});

await test('free ad-libbing in a key is graded', async () => {
  const { browser, page, problems, base } = await session('improv');
  await page.goto(`${base}/lesson/adlib-1`);
  await letsGo(page);
  const m = await waitForText(page, /In the key (\d+)% . variety (\d+)%/, 45000);
  assert.ok(Number(m[1]) >= 90 && Number(m[2]) >= 60, `in key ${m[1]}%, variety ${m[2]}%`);
  await browser.close();
  assert.deepEqual(problems, []);
});

await test('an in-app browser is told to open a real one', async () => {
  const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.20.113 (iPhone14,5; iOS 17_4)';
  const { browser, page, base } = await session('quiet', { userAgent: ua, micAllowed: false });
  await page.goto(`${base}/lesson/pitch-1`);
  await letsGo(page);
  await waitForText(page, /Open Belto in your browser/, 8000);
  assert.match(await body(page), /Instagram/);
  await browser.close();
});

await test('a crash shows the friendly screen, not a blank page', async () => {
  const { browser, page, base } = await session('quiet', { extra: { activity: 5 } });
  await page.goto(`${base}/home`);
  await waitForText(page, /Pip dropped the mic/, 8000);
  assert.match(await body(page), /Reload Belto/);
  assert.match(await body(page), /progress is saved/i);
  await browser.close();
});

await test('sour note: ten rounds of finding the out-of-tune note, then a result', async () => {
  const { browser, page, problems, base } = await session('quiet');
  // Record every pitch the page's synthesizer is told to make, so the test can check the audio itself.
  await page.addInitScript(() => {
    const original = AudioContext.prototype.createOscillator;
    window.__osc = [];
    AudioContext.prototype.createOscillator = function () {
      const o = original.call(this);
      const p = o.frequency;
      const rec = { init: null, events: [] };
      const set = p.setValueAtTime.bind(p);
      const ramp = p.exponentialRampToValueAtTime.bind(p);
      p.setValueAtTime = (v, t) => (rec.events.push(['set', v, t]), set(v, t));
      p.exponentialRampToValueAtTime = (v, t) => (rec.events.push(['ramp', v, t]), ramp(v, t));
      const d = Object.getOwnPropertyDescriptor(AudioParam.prototype, 'value');
      Object.defineProperty(p, 'value', { get: () => d.get.call(p), set: (v) => ((rec.init = v), d.set.call(p, v)) });
      const begin = o.start.bind(o);
      o.start = (when) => ((rec.when = when), begin(when));
      window.__osc.push(rec);
      return o;
    };
  });
  // GitHub's runners are slower than a laptop. Slow this page down too, so timing-sensitive checks can't pass only on a fast machine.
  await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  // Messages come and go in a couple of seconds, so record every one instead of trying to catch them while polling.
  await page.addInitScript(() => {
    window.__seen = [];
    const note = (sel, tag) => {
      const t = document.querySelector(sel)?.textContent?.trim();
      if (t && window.__seen[window.__seen.length - 1]?.[1] !== t) window.__seen.push([tag, t]);
    };
    new MutationObserver(() => {
      note('.sour__level', 'line');
      note('.scope__cents', 'label');
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await page.goto(`${base}/practice/sour`);
  await waitForText(page, /Major chords/, 8000);
  assert.match(await body(page), /Opens when you catch a note 18 cents off/, 'harder chords start locked');
  await page.getByRole('button', { name: /^start$/i }).click();
  for (let round = 1; round <= 10; round++) {
    await page.waitForFunction(() => document.querySelector('.scope__lane') && !document.querySelector('.scope__lane')?.hasAttribute('disabled'), null, { timeout: 8000 });
    assert.equal(await page.locator('.scope__lane').count(), 3, 'three notes in a major chord');
    // Nothing on screen may point at the sour note before the answer: no marks, no cents label.
    assert.equal(await page.locator('.scope__lane[data-state]').count(), 0, 'no lane is marked before answering');
    assert.equal(await page.locator('.scope__cents').count(), 0, 'no cents label before answering');
    const levelCents = round === 1 ? Number(/(\d+) cents off/.exec(await body(page))?.[1]) : 0;
    if (round === 1) {
      // Easy: the whole chord together first (all three notes start at the same instant), then one by one, low to high.
      const listened = await page.evaluate(() => window.__osc.filter((o) => o.when !== undefined).map((o) => ({ when: o.when, hz: o.init ?? o.events[0]?.[1] })));
      const plan = startsOf(listened);
      assert.equal(plan.starts.length, 4, `Easy: the chord, then three single notes (starts: ${plan.starts.join(', ')})`);
      assert.deepEqual(plan.counts, [12, 4, 4, 4], 'the first sound is all 3 notes (12 partials); then one note (4 partials) at a time');
      assert.ok(plan.starts[1] - plan.starts[0] >= 2.0 + 0.4, 'a pause after the chord');
      assert.ok(plan.starts[2] - plan.starts[1] >= 1.1 && plan.starts[3] - plan.starts[2] >= 1.1, 'each single note waits for the one before');
      assert.ok(plan.lowest[1] < plan.lowest[2] && plan.lowest[2] < plan.lowest[3], `single notes go low to high (${plan.lowest.slice(1).map(Math.round).join(', ')} Hz)`);
      assert.ok(Math.abs(plan.lowest[0] / plan.lowest[1] - 1) < 1e-3, 'the chord starts on the same lowest note');
      await page.evaluate(() => (window.__osc.length = 0)); // forget the first listen; keep what the answer plays
    }
    await page.locator('.scope__lane').nth(round % 3).click();
    // The answer is explained, with the cents, and the sour note is marked.
    await waitForText(page, /(Yes!|Not quite\.) The (low|middle|high) note was \d+ cents (flat|sharp)/, 4000);
    assert.equal(await page.locator('.scope__lane[data-state="off"], .scope__lane[data-state="fixed"]').count(), 1, 'exactly one lane is marked');
    if (round === 1) {
      // The lesson: the sour note is tuned into place (the label counts down to "In tune"), then the real notes play one by one.
      // The last message stays on screen, so wait for that; the earlier ones are checked from the recording.
      await waitForText(page, /That is how it should sound/, 25000);
      const seen = await page.evaluate(() => window.__seen);
      const lines = seen.filter((x) => x[0] === 'line').map((x) => x[1]);
      const at = (re) => lines.findIndex((l) => re.test(l));
      assert.ok(at(/Tuning the (low|middle|high) note (up|down)/) >= 0, `a "Tuning the ... note" message was shown (saw: ${lines.join(' | ')})`);
      assert.ok(at(/Now the real notes/) > at(/Tuning the/), 'then "Now the real notes"');
      assert.ok(at(/That is how it should sound/) > at(/Now the real notes/), 'then "That is how it should sound"');
      const labels = seen.filter((x) => x[0] === 'label').map((x) => x[1]);
      assert.ok(labels.some((l) => /In tune/.test(l)), `the label ended on "In tune" (saw: ${labels.join(' | ')})`);
      assert.match(labels[0], /^\d+¢ (sharp|flat)$/, 'the label started with how far off it was');
      assert.equal(await page.locator('.scope__lane[data-state="fixed"]').count(), 1, 'the corrected lane turns to "fixed"');

      // The audio itself: one note's four partials start off-pitch and ramp to exactly the true pitch; nothing else moves.
      const noteName = (await page.locator('.scope__lane[data-state="fixed"] .scope__tag em').innerText()).trim();
      const names = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
      const m = /^([A-G]#?)(\d)$/.exec(noteName);
      const trueHz = 440 * 2 ** ((names[m[1]] + (Number(m[2]) + 1) * 12 - 69) / 12);
      const osc = await page.evaluate(() => window.__osc);
      const gliding = osc.filter((o) => o.events.some((e) => e[0] === 'ramp'));
      assert.equal(gliding.length, 4, 'only the sour note (its 4 partials) is tuned');
      const fundamental = gliding.reduce((a, b) => (a.events.find((e) => e[0] === 'ramp')[1] < b.events.find((e) => e[0] === 'ramp')[1] ? a : b));
      const end = fundamental.events.find((e) => e[0] === 'ramp')[1];
      const start = fundamental.events.find((e) => e[0] === 'set')[1];
      assert.ok(Math.abs(end / trueHz - 1) < 1e-4, `glide ends on the true pitch (${end} vs ${trueHz})`);
      const centsOff = 1200 * Math.log2(start / end);
      assert.ok(Math.abs(Math.abs(centsOff) - levelCents) < 0.01, `glide starts ${levelCents} cents off (got ${centsOff.toFixed(3)})`);
      // Sharp notes are brought down, flat ones up.
      const sharp = /note was \d+ cents sharp/.test(await body(page));
      assert.equal(centsOff > 0, sharp, `a ${sharp ? 'sharp' : 'flat'} note must start ${sharp ? 'above' : 'below'} the true pitch`);
      // Then the real notes play: later oscillators, none moving, with the corrected note on its true pitch.
      const lastGlide = osc.map((o, i) => (o.events.some((e) => e[0] === 'ramp') ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
      const real = osc.slice(lastGlide + 1).filter((o) => !o.events.some((e) => e[0] === 'ramp'));
      assert.ok(real.length >= 24, 'the real notes (the chord, then 3 single notes: 24 oscillators) play after the glide');
      const again = startsOf(real.map((o) => ({ when: o.when, hz: o.init })));
      assert.deepEqual(again.counts, [12, 4, 4, 4], 'the real notes play the same way: together first, then one by one');
      assert.ok(again.starts[2] - again.starts[1] >= 1.1 && again.starts[3] - again.starts[2] >= 1.1, 'each real note waits for the one before');
      assert.ok(real.some((o) => Math.abs(o.init / trueHz - 1) < 1e-4), 'the real notes include the corrected note on its true pitch');
      // The other notes never move: constant pitch, no ramps.
      const steady = osc.filter((o) => !o.events.some((e) => e[0] === 'ramp'));
      assert.ok(steady.length >= 8, 'the other notes just sit still');
    }
    await page.getByRole('button', { name: /^(next|see my result)/i }).click();
  }
  await waitForText(page, /Sharpest catch/, 8000);
  assert.match(await body(page), /of 10 caught/);
  await browser.close();
  assert.deepEqual(problems, []);
});

await test('sour note: hard levels play the notes one at a time only', async () => {
  // An ear level of 7 starts a game on level 5 (Hard, 8 cents).
  const { browser, page, problems, base } = await session('quiet', { extra: { tuneLevel: 7 } });
  await page.addInitScript(() => {
    window.__osc = [];
    const original = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      const o = original.call(this);
      const rec = { init: null };
      const d = Object.getOwnPropertyDescriptor(AudioParam.prototype, 'value');
      Object.defineProperty(o.frequency, 'value', { get: () => d.get.call(o.frequency), set: (v) => ((rec.init = v), d.set.call(o.frequency, v)) });
      const begin = o.start.bind(o);
      o.start = (when) => ((rec.when = when), begin(when));
      window.__osc.push(rec);
      return o;
    };
  });
  await page.goto(`${base}/practice/sour`);
  await waitForText(page, /Your sharpest catch so far: 5 cents/, 8000);
  await page.getByRole('button', { name: /^start$/i }).click();
  await waitForText(page, /Hard . 8 cents off . major chord . one by one/, 8000);
  assert.doesNotMatch(await body(page), /together, then one by one/);
  await page.waitForFunction(() => window.__osc.length >= 12, null, { timeout: 8000 });
  const plan = startsOf(await page.evaluate(() => window.__osc.map((o) => ({ when: o.when, hz: o.init }))));
  assert.deepEqual(plan.counts, [4, 4, 4], 'three single notes, never all together');
  assert.ok(plan.starts[1] - plan.starts[0] >= 1.1 && plan.starts[2] - plan.starts[1] >= 1.1, 'each waits for the one before');
  assert.ok(plan.lowest[0] < plan.lowest[1] && plan.lowest[1] < plan.lowest[2], 'low to high');
  await browser.close();
  assert.deepEqual(problems, []);
});

await test('friends: one click copies the invite link and says so, even without the clipboard API', async () => {
  const { browser, page, base } = await session('quiet', { base: mock, clipboard: true });
  await page.goto(`${base}/friends`);
  await page.getByRole('button', { name: /continue with google/i }).click({ timeout: 10000 });
  await waitForText(page, /Friend requests/, 15000);
  const link = `${base}/add/PIP42X`;
  const clip = () => page.evaluate(() => navigator.clipboard.readText());

  // The normal way.
  await page.getByRole('button', { name: /copy invite link/i }).click();
  await waitForText(page, /Copied to your clipboard/, 4000);
  assert.match(await body(page), /Link copied!/, 'the button itself confirms');
  assert.equal(await clip(), link, 'the clipboard holds the invite link');
  assert.match(await body(page), new RegExp(link.replace(/[./]/g, '\\$&')), 'the link is shown so people can see what was copied');

  // The code button says so too.
  await page.getByRole('button', { name: /^copy code/i }).click();
  await waitForText(page, /Code\s+PIP42X\s+copied/, 4000);
  assert.equal(await clip(), 'PIP42X');

  // The modern API refused: the old way still copies.
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('blocked')); });
  await page.evaluate(() => navigator.clipboard.writeText = navigator.clipboard.writeText);
  await page.getByRole('button', { name: /copy invite link/i }).click();
  await waitForText(page, /Copied to your clipboard/, 4000);

  // Nothing works: show the link to copy by hand rather than claiming success.
  await page.evaluate(() => { document.execCommand = () => false; });
  await page.waitForTimeout(4200);
  await page.getByRole('button', { name: /copy invite link/i }).click();
  await waitForText(page, /wouldn't let us copy it/, 4000);
  assert.equal(await page.getByLabel('Invite link', { exact: true }).inputValue(), link);
  assert.doesNotMatch(await body(page), /Copied to your clipboard/);
  await browser.close();
});

await test('friends: block, report, unblock, download data, delete account', async () => {
  const { browser, page, base } = await session('quiet', { base: mock });
  await page.goto(`${base}/friends`);
  await page.getByRole('button', { name: /continue with google/i }).click({ timeout: 10000 });
  await waitForText(page, /Friend requests/, 15000);
  await page.getByRole('button', { name: /block or report theo/i }).click();
  await page.getByLabel('Spam or advertising').check();
  await page.getByRole('button', { name: /report and block/i }).click();
  await waitForText(page, /Theo is blocked/, 8000);
  await waitForText(page, /Blocked[\s\S]*can't send you requests/, 8000);
  await page.getByRole('button', { name: /^unblock$/i }).click();
  await page.waitForFunction(() => !/can't send you requests/.test(document.body.innerText), null, { timeout: 8000 });

  await page.goto(`${base}/profile`);
  await waitForText(page, /Download my data/, 8000);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /download/i }).first().click()]);
  assert.match(download.suggestedFilename(), /^belto-my-data-\d{4}-\d{2}-\d{2}\.json$/);
  const saved = JSON.parse(readFileSync(await download.path(), 'utf8'));
  assert.ok(saved.onThisDevice && saved.inTheCloud, 'export holds device and cloud data');
  await page.getByRole('button', { name: /^delete$/i }).click();
  await page.getByRole('button', { name: /delete forever/i }).click();
  await waitForText(page, /account and everything stored with it is deleted/i, 8000);
  assert.doesNotMatch(await body(page), /Delete my account\s+Removes/);
  await browser.close();
});

await prod.close();
await mock.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
