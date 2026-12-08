// ═══════════════════════════════════════════════════════════════════════════════
// SAMPLE DATA — deterministic (seeded). Nov 2 – Dec 7 2026, holidays and one sick day.
// Not real data. A sleep/screen signal is built in so Insights has something to find.
// ═══════════════════════════════════════════════════════════════════════════════

function sampleData() {
  let seed = 20261102;
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  let seed2 = 7;   // second stream for home blocks so the school stream (and its built-in signal) stays as it was
  const rnd2 = () => { seed2 |= 0; seed2 = seed2 + 0x6D2B79F5 | 0; let t = Math.imul(seed2 ^ seed2 >>> 15, 1 | seed2); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pick2 = a => a[Math.floor(rnd2() * a.length)];
  const pick = a => a[Math.floor(rnd() * a.length)];
  const r1 = (lo, hi, step) => Math.round((lo + rnd() * (hi - lo)) / step) * step;

  const GOOD = { _: ['Good', 'Good', 'Great job', 'Good, followed directions', 'Good day in this block'],
    transitions: ['Lined up independently', 'Transitioned to carpet with 1 prompt', 'Came in from recess easily'],
    task: ['Started work right away and finished', 'Finished worksheet with 2 prompts', 'Completed writing independently'],
    regulation: ['Stayed calm when frustrated', 'Got upset but calmed down with 1 prompt', 'Used calm-down corner, recovered'],
    space: ['Kept hands to self in line'],
    materials: ['Unpacked backpack independently', 'Packed up with 1 reminder'] };
  const BAD = { transitions: ['Hard time leaving recess, 3 prompts', 'Refused to line up, needed 4 prompts', 'Would not stop playing, 3 prompts to clean up'],
    task: ['Did not start writing, 3 prompts', 'Left task unfinished', 'Refused worksheet'],
    regulation: ['Cried and yelled when asked to stop', 'Meltdown over seat, took 10 min', 'Screamed at a friend', 'Upset about losing a game, 3 prompts to calm'],
    space: ['Pushed a friend in line', 'Grabbed toys from peers'],
    materials: ['Needed 3 prompts to unpack folder', 'Did not pack up, 4 reminders'] };
  const HOME = ['Calm evening, read two books', 'Tired after school, early bedtime', 'Upset at dinner, settled after bath', 'Played outside with neighbors', 'Good day, no big feelings', 'Hard bedtime, up late', 'Happy and cooperative all evening', 'Cried when screen time ended'];
  const ACT_NOTE = { Park: ['Played well with other kids', 'Hard time leaving the park, cried', 'Shared the swing, good'], Playdate: ['Great playdate, shared toys', 'Grabbed toys from friend, calmed down after'],
    Swim: ['Loved it', 'Good listening with the instructor'], Bike: ['Fell once, recovered quickly'], Reading: ['Calm, read two books', 'Did not want to stop, mild whining'],
    'Board games': ['Lost and got upset, settled after a few minutes', 'Good sport today'], Errands: ['Fine', 'Meltdown in the store, 10 min'], 'Family outing': ['Good day, tired at the end', 'Whining in the car on the way home'] };
  const off = { '2026-11-11': 'Veterans Day', '2026-11-26': 'Thanksgiving', '2026-11-27': 'Thanksgiving break', '2026-12-03': 'Sick day' };

  const entries = {};
  for (let ds = '2026-11-02'; ds <= '2026-12-07'; ds = addDays(ds, 1)) {
    const weekend = isWeekend(ds);
    const bedMin = r1(weekend ? 90 : 60, weekend ? 210 : 180, 15);                // minutes after 18:00 → 19:00–21:30
    const sleep = Math.round(4 * (11.2 - bedMin / 90 + (rnd() - 0.5))) / 4;
    const screen = r1(weekend ? 40 : 10, weekend ? 180 : 120, 5), exercise = r1(0, weekend ? 3 : 1.5, 0.25);
    const sky = pick(['Rain', 'Rain', 'Overcast', 'Overcast', 'Partly cloudy', 'Sunny']);
    const bh = Math.floor(bedMin / 60) + 18, bm = bedMin % 60;
    const e = blankEntry();
    e.school = off[ds] ? false : null;
    e.home = (off[ds] ? off[ds] + '. ' : '') + pick(HOME);
    e.vars = { sleep, screen, exercise, bedtime: pad2(bh) + ':' + pad2(bm) };
    e.weather = { high: r1(39, 54, 1), rain: sky === 'Rain' ? r1(0.1, 0.8, 0.05) : 0, sky };
    const acts = DEFAULT_ACTIVITIES.filter(() => rnd() < (weekend ? 0.3 : 0.12));
    e.activities = acts.map(name => ({ name, when: pick(TIMES_OF_DAY), minutes: r1(20, weekend ? 150 : 60, 10), note: rnd() < 0.7 ? pick(ACT_NOTE[name] || ['Fine']) : '' }));
    const quality = 1.6 * (sleep - 9.5) - 0.02 * (screen - 60);           // built-in signal (fake data)
    for (const b of DEFAULT_HOME_BLOCKS) {                                   // home routine: sparse notes, same signal
      if (rnd2() > 0.25) continue;
      const pGood = 1 / (1 + Math.exp(-(1.0 + quality + (rnd2() - 0.5))));
      const g = b.kind === 'hometrans' ? pick2(['transitions', 'regulation']) : pick2(['regulation', 'space']);
      e.homeBlocks[b.id] = rnd2() < pGood ? (rnd2() < 0.6 ? pick2(GOOD._) : pick2(GOOD[g])) : pick2(BAD[g]);
    }
    if (!weekend && !off[ds]) {
      for (const b of DEFAULT_BLOCKS) {
        if (b.kind === 'materials' ? rnd() > 0.15 : rnd() > 0.7) continue;  // materials notes are rare on purpose
        const pGood = 1 / (1 + Math.exp(-(1.1 + quality + (rnd() - 0.5))));
        const goal = b.kind === 'materials' ? 'materials' : pick(['regulation', 'regulation', 'transitions', 'task', 'space']);
        const g = goal === 'task' && b.kind !== 'lesson' ? 'transitions' : goal;
        e.blocks[b.id] = rnd() < pGood ? (rnd() < 0.55 && g !== 'materials' ? pick(GOOD._) : pick(GOOD[g])) : pick(BAD[g]);
      }
    }
    entries[ds] = e;
  }
  entries['2026-12-04'].blocks.recess = 'Rough recess, talk at pickup';   // shows the "needs review" path
  entries['2026-12-02'].blocks.lunch = 'Fine';                             // all engines neutral → review
  entries['2026-12-04'].homeBlocks.dinner = 'Bad';                         // negative, no goal → review + sentiment tag
  return { entries, settings: { ...defaultSettings(), childName: 'Student' } };
}
