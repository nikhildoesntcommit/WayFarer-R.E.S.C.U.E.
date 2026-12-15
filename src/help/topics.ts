/**
 * DOC-02. In-context help: one short "what is this" for every tool, result view and setting, each with a link to the
 * section of the Help page that says more. The texts live here and only here: the "?" buttons, the settings page and
 * the Help page's own list of settings all read them, and a test fails if a tool, a result view or a setting has none.
 *
 * Tool hints (on the bar under the plan) say how to use a tool; these say what it is for.
 */

export type HelpTab = 'project' | 'guide' | 'build';

/** The sections of the Help page a topic can point to: the tab it is on and the id of its heading. */
export const HELP_SECTIONS = {
  steps: { tab: 'guide', title: 'The five steps' },
  scan: { tab: 'guide', title: 'Scan a space' },
  draw: { tab: 'guide', title: 'Draw a layout' },
  layout: { tab: 'guide', title: '3D layout' },
  map: { tab: 'guide', title: 'Use the map' },
  mark: { tab: 'guide', title: 'Mark it' },
  navigate: { tab: 'guide', title: 'Move around a large plan' },
  results: { tab: 'guide', title: 'Read the results' },
  settings: { tab: 'guide', title: 'Settings' },
  trouble: { tab: 'guide', title: 'If something goes wrong' },
  maths: { tab: 'project', title: 'The mathematics inside' },
  measured: { tab: 'project', title: 'What was measured' },
  data: { tab: 'build', title: 'Data and assumptions' },
  privacy: { tab: 'build', title: 'Privacy' },
} as const satisfies Record<string, { tab: HelpTab; title: string }>;

export type HelpSection = keyof typeof HELP_SECTIONS;

/** The id of a section's heading on the Help page. */
export const sectionAnchor = (s: HelpSection): string => `help-${s}`;

export interface HelpTopic {
  title: string;
  /** one or two sentences: what it is and why it matters */
  what: string;
  more: HelpSection;
}

const t = (title: string, what: string, more: HelpSection): HelpTopic => ({ title, what, more });

export const HELP_TOPICS = {
  // editor tools: the building
  'tool.select': t('Select', 'Picks things on the plan so you can move, reshape, copy, turn or delete them, or type an exact size. Drag across empty floor to pick everything inside a box.', 'draw'),
  'tool.wall': t('Wall', 'Draws the walls people cannot pass. Draw the outer shell first and close it: only a closed outline has an inside and an outside.', 'draw'),
  'tool.room': t('Room', 'Four walls at once, from one drag. The fastest way to lay out a building of rectangular rooms.', 'draw'),
  'tool.door': t('Door', 'An opening in a wall that people can pass, with a clear width. A door in an inside wall is a passage between rooms; only a door in the outer wall can become an exit.', 'draw'),
  'tool.furniture': t('Furniture', 'Anything fixed that people must walk round: desks, benches, rows of seats, counters. It narrows the way and slows the crowd.', 'draw'),
  'tool.stairs': t('Stairs', 'Floor that people can cross, but slowly: stairs, ramps, rows of fixed seats.', 'draw'),
  'tool.measure': t('Measure', 'Reads distances on the plan without changing anything.', 'draw'),
  'tool.notes': t('Notes', 'Writes notes and dimension lines on the plan. They go into the report and never affect the simulation.', 'draw'),
  'tool.picture': t('Picture', 'A photo or scan of an existing floor plan, laid under the drawing so its walls can be traced.', 'draw'),
  'tool.erase': t('Eraser', 'Removes what you tap. Undo brings it back.', 'draw'),
  'tool.calibrate': t('Calibrate', 'Sets the true scale of the whole plan from one distance you know, such as a door (about 0.9 m) or a measured wall.', 'draw'),
  'tool.pan': t('Pan', 'Moves the view without touching the plan. Two fingers, Space and drag, or the trackpad do the same with any tool.', 'navigate'),
  // editor tools: people and hazards
  'tool.exit': t('Exit', 'Marks a door in the outer wall as a final way out. People walk to the exits; a building with none cannot be simulated.', 'mark'),
  'tool.area': t('Area', 'Where people are when the alarm sounds, and how many. Areas only decide where people start.', 'mark'),
  'tool.hotspot': t('Hotspot', 'A point where people gather, densest at the centre: a stall, a stage, the door of a ride.', 'mark'),
  'tool.fire': t('Fire', 'Where a fire starts. It grows over time; people avoid it and its smoke, and the results report who was exposed.', 'mark'),
  'tool.block': t('Block exit', 'Puts an exit out of use from a chosen time, as if smoke or a locked door closed it. Shows how much the building relies on that exit.', 'mark'),
  'tool.nogo': t('Hazard zone', 'Floor that closes, slows people or becomes dangerous at a time you choose: a flooded corridor, a collapsed stair.', 'mark'),
  'tool.assembly': t('Assembly', 'The place outside where people gather once they are out. The results report how long it takes everyone to reach it.', 'mark'),

  // the simulation and its results
  'sim.trials': t('Trials', 'The same evacuation run many times with a different crowd each time: who stands where, how fast each person walks, how quickly each reacts. The run stops early once the answer has settled.', 'results'),
  'sim.p50': t('P50', 'The time by which half the people are out, in a typical trial.', 'results'),
  'sim.p95': t('P95', 'The time by which 95 out of 100 people are out. It is the figure that matters for safety: most of the danger is in the slowest few.', 'results'),
  'results.findings': t('Findings', 'Problems found in the result, in plain words, worst first. Each one says why, with the numbers behind it, and most suggest a change to test.', 'results'),
  'results.whatif': t('What if…', 'Tests one change against the same crowds as the original, so the difference is the change and not chance. Keep change adopts it.', 'results'),
  'results.indicators': t('Indicators', 'Each tile answers one question about the building and says what its answer rests on. No single word sums a building up.', 'results'),
  'results.tab.time': t('Over time', 'How many people are out, and where they are, as the evacuation goes on.', 'results'),
  'results.tab.spread': t('Spread', 'How the evacuation time varies from one trial to the next. A wide spread means the building is sensitive to who is where.', 'results'),
  'results.tab.unknowns': t('Uncertainty', 'How much of the answer comes from not knowing this crowd exactly, and which unknown matters most, so you know what is worth measuring.', 'results'),
  'results.tab.doors': t('Doors', 'How many people each door passed per second, against what it can pass. A door at its limit is where a queue forms.', 'results'),
  'results.tab.maps': t('Maps', 'Where on the plan crowds got thick, people waited, or smoke reached. Over 3.5 people per square metre is dangerous.', 'results'),
  'results.tab.replay': t('Replay', 'One trial played back, person by person, to see how a queue builds.', 'results'),
  'results.tab.tables': t('Tables', 'Every figure behind the charts, sortable, for checking or copying.', 'results'),
  'results.tab.export': t('Export', 'The result as files for a spreadsheet or for other evacuation tools: summary, curves, every trial, trajectories.', 'results'),

  // settings
  'setting.textScale': t('Text size', 'Enlarges all text and spacing. Numbers on the plan stay readable; use the zoom buttons to enlarge the plan itself.', 'settings'),
  'setting.highContrast': t('High contrast', 'Pure black on white, black borders and thicker outlines. For bright sunlight or low vision.', 'settings'),
  'setting.colourBlind': t('Colour-blind-safe colours', 'Danger is shown in orange and safe in blue instead of red and green; warnings also change their border style. Every status is also written as a word.', 'settings'),
  'setting.reducedMotion': t('Reduce motion', 'Turns off animated reveals and fades. Starts on if your device already asks for reduced motion.', 'settings'),
  'setting.largeTargets': t('Larger touch targets', 'Makes buttons, fields and tool icons taller so they are easier to hit with a thumb or a shaky hand.', 'settings'),
} as const satisfies Record<string, HelpTopic>;

export type TopicId = keyof typeof HELP_TOPICS;

export const topicOf = (id: TopicId): HelpTopic => HELP_TOPICS[id];
export const isTopic = (id: string): id is TopicId => Object.prototype.hasOwnProperty.call(HELP_TOPICS, id);
