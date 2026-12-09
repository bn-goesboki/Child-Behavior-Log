// ═══════════════════════════════════════════════════════════════════════════════
// CONSTANTS — defaults only. Everything editable lives in settings (Settings tab).
// ═══════════════════════════════════════════════════════════════════════════════

const APP_VERSION = '0.7.4';
const WIPE_CODE = '3865';   // asked for before deleting a shared log. A speed bump only: this file is public. The database allows the wipe only for the log's owner.
const ICON_DATA = /*__ICON__*/''/*__END_ICON__*/;   // data URL of the app icon, filled in by build.py
const APP_NAME = 'Behavior Log';
const SAVE_DEBOUNCE_MS = 800;
const MIN_DAYS_FOR_INSIGHT = 10;   // days with data before a correlation is reported
const ALPHA = 0.05;                // false-discovery rate (Benjamini-Hochberg)
const ROLLING_DAYS = 7;            // centered rolling mean on charts
const LAGS = [0, 1, 2];            // factor k days before → outcome today

// IEP goals (draft IEP, start 11/16/2026). Each measured as 4 of 5 opportunities with ≤2 adult prompts.
const IEP_GOALS = [
  { id: 'transitions', label: 'Transitions', desc: 'Moves between activities and places' },
  { id: 'materials', label: 'Materials', desc: 'Unpacks and packs up own materials' },
  { id: 'task', label: 'Start & finish work', desc: 'Begins and completes assigned tasks' },
  { id: 'regulation', label: 'Emotional regulation', desc: 'Stays calm or recovers when upset' },
  { id: 'space', label: 'Personal space', desc: 'Keeps safe body and personal space' }
];
const IEP_CRITERION = { window: 5, needed: 4, maxPrompts: 2 };

// Severity of a problem in one note, per goal. 0 = goal met.
const SEVERITY = [
  { v: 0, label: 'Met', kind: 'ok' },
  { v: 1, label: 'Mild', kind: 'mild' },
  { v: 2, label: 'Moderate', kind: 'mod' },
  { v: 3, label: 'Severe', kind: 'sev' }
];
// Reconciled score s (−1..+1) → severity. Neutral band is "no opinion".
const NEUTRAL_BAND = 0.05;
const SEVERITY_CUTS = [-0.7, -0.35, -NEUTRAL_BAND];   // ≤ −0.7 severe, ≤ −0.35 moderate, ≤ −0.05 mild
const REVIEW_SPREAD = 0.5;                            // engines further apart than this → human review
// Words that general sentiment lists misread in this setting ("block" is negative in VADER, "friend" positive)
const DOMAIN_NEUTRAL = ['block', 'blocks', 'play', 'playing', 'played', 'friend', 'friends', 'peer', 'peers', 'line', 'game', 'games', 'toy', 'toys'];

// Scoring engines. weight = base trust; each engine also reports its own confidence per note.
const ENGINES = [
  { id: 'rules', label: 'Codebook rules', weight: 0.35, local: true },
  { id: 'vader', label: 'VADER', weight: 0.25, local: true },
  { id: 'afinn', label: 'AFINN-165', weight: 0.10, local: true },
  { id: 'claude', label: 'Claude API', weight: 0.60, local: false },
  { id: 'gemini', label: 'Gemini API', weight: 0.60, local: false }
];
// Online engines: only one can be on at a time (settings.onlineEngine)
const ONLINE = {
  claude: { label: 'Claude (Anthropic)', keyField: 'apiKey', modelField: 'claudeModel', models: [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', inPerM: 4, outPerM: 20 },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', inPerM: 0.10, outPerM: 0.50 }] },
  gemini: { label: 'Gemini (Google)', keyField: 'geminiKey', modelField: 'geminiModel', models: [
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (free tier: 500 requests/day)', inPerM: 0.30, outPerM: 2.50 },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (free tier: 20 requests/day)', inPerM: null, outPerM: null }] }
};
const CLAUDE_MODELS = ONLINE.claude.models;
// Gap between online calls, per model (free Gemini tier, Oct 2026 readings: 3.8 Flash 5 requests/min and 20/day; 3.5 Flash-Lite 15/min and 500/day). Notes go in batches so each request scores several.
const ONLINE_MIN_GAP_MS = { 'claude-opus-5-5': 1500, 'claude-haiku-5-5': 1500, 'gemini-3.8-flash': 13000, 'gemini-3.5-flash-lite': 4500 };
const ONLINE_BATCH = 10;   // notes per request
const CLAUDE_TOKENS_PER_NOTE = { input: 320, output: 90 };   // rough, for cost estimates only

// kind decides which goals a plain "Good" counts toward:
// every block → transitions, regulation, space; lesson → + task; materials → + materials; home → regulation, space
const DEFAULT_BLOCKS = [
  ['unpack', 'Unpack', 'materials'], ['morning', 'Morning Meeting', 'lesson'], ['ufli', 'UFLI', 'lesson'],
  ['snack', 'Snack', 'routine'], ['recess', 'Recess', 'routine'], ['emerge', 'Emerge!', 'lesson'],
  ['lunch', 'Lunch', 'routine'], ['recesspm', 'Recess PM', 'routine'], ['readaloud', 'Read Aloud', 'lesson'],
  ['math', 'Math/Art', 'lesson'], ['snackpm', 'Snack PM', 'routine'], ['quiet', 'Quiet Time', 'routine'],
  ['science', 'Science/Social Studies', 'lesson'], ['specialists', 'Specialists', 'lesson'],
  ['choice', 'Choice Time', 'routine'], ['packup', 'Pack-up', 'materials']
].map(([id, label, kind]) => ({ id, label, kind, active: true, builtin: true }));

// Home blocks: a fixed daily routine, in the same format as school blocks. kind 'home' → regulation, space; 'hometrans' → + transitions
const DEFAULT_HOME_BLOCKS = [
  ['wakeup', 'Wake-up', 'hometrans'], ['gettingready', 'Getting ready', 'hometrans'], ['breakfast', 'Breakfast', 'home'], ['dropoff', 'Drop-off', 'hometrans'],
  ['pickup', 'Pick-up', 'hometrans'], ['afterschool', 'After school', 'home'], ['dinner', 'Dinner', 'home'], ['homework', 'Homework / reading', 'home'],
  ['bath', 'Bath', 'hometrans'], ['bedtimeroutine', 'Bedtime routine', 'hometrans']
].map(([id, label, kind]) => ({ id, label, kind, active: true, builtin: true }));
const BLOCK_KINDS = { lesson: 'Lesson', routine: 'Routine', materials: 'Materials', home: 'Home', hometrans: 'Home transition' };

const VAR_TYPES = ['number', 'yesno', 'choice', 'time'];
const DEFAULT_VARIABLES = [
  { id: 'sleep', label: 'Sleep (last night)', type: 'number', unit: 'hours', min: 0, max: 16, active: true, builtin: true },
  { id: 'bedtime', label: 'Bedtime (last night)', type: 'time', active: true, builtin: true },
  { id: 'screen', label: 'Screen time', type: 'number', unit: 'min', min: 0, max: 720, active: true, builtin: true },
  { id: 'exercise', label: 'Exercise', type: 'number', unit: 'hours', min: 0, max: 12, active: true, builtin: true },
  { id: 'breakfast', label: 'Ate breakfast', type: 'yesno', active: false, builtin: false },
  { id: 'morningmood', label: 'Mood at drop-off', type: 'choice', options: ['Calm', 'OK', 'Upset'], active: false, builtin: false }
];

const DEFAULT_ACTIVITIES = ['Park', 'Playdate', 'Swim', 'Bike', 'Reading', 'Board games', 'Errands', 'Family outing'];
const TIMES_OF_DAY = ['Morning', 'Afternoon', 'Evening'];
const DEFAULT_WEEKEND_PLANS = { 6: [['Park', 'Morning', 60], ['Reading', 'Evening', 20]], 0: [['Family outing', 'Afternoon', 120]] };

// Weather (zip 98074). Ordered from clearest to wettest so it can be used as a number.
const SKY = ['Sunny', 'Partly cloudy', 'Overcast', 'Rain', 'Snow'];
const WEATHER_LOC = { zip: CONFIG.weatherZip, lat: 47.617, lon: -122.047 };

// Direction research usually finds (for the "unexpected link" flag). dir: +1 = factor up → behavior better.
const EXPECTED = {
  v_sleep: { dir: +1, ref: 'astill2012', note: 'shorter sleep goes with more behavior problems (r ≈ .09 over 86 studies)' },
  v_bedtime: { dir: -1, ref: 'astill2012', note: 'later bedtime usually means shorter sleep; see sleep' },
  v_screen: { dir: -1, ref: 'eirich2022', note: 'more screen time goes with more externalizing problems (r ≈ .11 over 90 samples)' },
  v_exercise: { dir: +1, ref: 'wood2020', note: 'physical activity improved attention in 4 of 4 preschool studies; other self-regulation evidence is mixed' },
  v__acts: { dir: 0, ref: null, note: 'no established direction' },
  v__high: { dir: 0, ref: 'essa1990', note: 'weather studies find changes in play and activity, not a consistent direction for behavior' },
  v__rain: { dir: 0, ref: 'essa1990', note: 'weather studies find changes in play and activity, not a consistent direction for behavior' },
  v__sky: { dir: 0, ref: 'campos2026', note: 'cloudy, cold days mean less physical activity; no direct behavior direction' },
  v__monday: { dir: 0, ref: null, note: 'no established direction' }
};
const REFS = {
  astill2012: 'Astill, R. G., van der Heijden, K. B., van IJzendoorn, M. H., & van Someren, E. J. W. (2012). Sleep, cognition, and behavioral problems in school-age children: A century of research meta-analyzed. Psychological Bulletin, 138(6), 1109–1138.',
  eirich2022: 'Eirich, R., McArthur, B. A., Anhorn, C., McGuinness, C., Christakis, D. A., & Madigan, S. (2022). Association of screen time with internalizing and externalizing behavior problems in children 12 years or younger: A systematic review and meta-analysis. JAMA Psychiatry, 79(5), 393–405.',
  wood2020: 'Wood, A. P., Nocera, V. G., Kybartas, T. J., & Coe, D. P. (2020). Physical activity and cognitive aspects of self-regulation in preschool-aged children: A systematic review. International Journal of Environmental Research and Public Health, 17(18), 6576.',
  essa1990: 'Essa, E. L., Hilton, J. M., & Murray, C. I. (1990). The relationship between weather and preschoolers\' behavior. Children\'s Environments Quarterly, 7(3), 32–36.',
  campos2026: 'Campos-Garzón, P. et al. (2026). Sunny days, cloudy behavior? Associations between weather patterns and movement behaviors in preschoolers using compositional data analysis. Environmental Research, 305(Pt 1), 124902.',
  hutto2014: 'Hutto, C. J., & Gilbert, E. E. (2014). VADER: A parsimonious rule-based model for sentiment analysis of social media text. Proceedings of ICWSM-14.',
  nielsen2011: 'Nielsen, F. Å. (2011). A new ANEW: Evaluation of a word list for sentiment analysis in microblogs. Proceedings of the ESWC2011 Workshop on Making Sense of Microposts, 93–98.',
  hsieh2005: 'Hsieh, H.-F., & Shannon, S. E. (2005). Three approaches to qualitative content analysis. Qualitative Health Research, 15(9), 1277–1288.',
  spearman1904: 'Spearman, C. (1904). The proof and measurement of association between two things. American Journal of Psychology, 15(1), 72–101.',
  fieller1957: 'Fieller, E. C., Hartley, H. O., & Pearson, E. S. (1957). Tests for rank correlation coefficients. I. Biometrika, 44(3/4), 470–481.',
  bh1995: 'Benjamini, Y., & Hochberg, Y. (1995). Controlling the false discovery rate. Journal of the Royal Statistical Society B, 57(1), 289–300.',
  kazdin2011: 'Kazdin, A. E. (2011). Single-Case Research Designs (2nd ed.). Oxford University Press.'
};

// Strength bands (Bob's spec): Low/not enough 0-30, Medium 31-69, High 70-100
const BANDS = [
  { max: 30, label: 'Low', key: 'low' },
  { max: 69, label: 'Medium', key: 'med' },
  { max: 100, label: 'High', key: 'high' }
];

const NAV = [
  ['school', 'School'], ['home', 'Home'], ['iep', 'Goals'], ['insights', 'Insights'], ['charts', 'Charts'],
  ['settings', 'Settings'], ['research', 'Research']   // research stays last
];

// Colors live in CSS variables (template_head.html); charts use these series colors
const GOAL_COLORS = { transitions: '#2563eb', materials: '#d97706', task: '#059669', regulation: '#db2777', space: '#7c3aed', overall: '#6b7280', mood: '#0891b2', home: '#7c3aed' };
