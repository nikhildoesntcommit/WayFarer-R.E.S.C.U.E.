/**
 * DOC-02. In-context help: one short "what is this" for every tool, result view and setting, each with a link to the
 * section of the Help page that says more. The texts live here and only here: the "?" buttons, the settings page and
 * the Help page's own list of settings all read them, and a test fails if a tool, a result view or a setting has none.
 *
 * Tool hints (on the bar under the plan) say how to use a tool; these say what it is for.
 */

export type HelpTab = 'project' | 'guide' | 'tests' | 'exhibition';

/** The sections of the Help page a topic can point to: the tab it is on and the id of its heading. */
export const HELP_SECTIONS = {
  steps: { tab: 'guide', title: 'In short' },
  scan: { tab: 'guide', title: 'Scan a room' },
  draw: { tab: 'guide', title: 'Draw a layout' },
  layout: { tab: 'guide', title: '3D layout' },
  map: { tab: 'guide', title: 'Use the map' },
  mark: { tab: 'guide', title: 'Mark it' },
  navigate: { tab: 'guide', title: 'Move around a plan' },
  results: { tab: 'guide', title: 'Read the results' },
  settings: { tab: 'guide', title: 'Settings' },
  trouble: { tab: 'guide', title: 'If something goes wrong' },
  how: { tab: 'project', title: 'How it works' },
  sources: { tab: 'project', title: 'Sources for natural disaster simulations' },
  data: { tab: 'project', title: 'Limits of the data' },
  privacy: { tab: 'project', title: 'Privacy' },
  tests: { tab: 'tests', title: 'Real-world tests' },
  exhibition: { tab: 'exhibition', title: 'Exhibition details' },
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
  'tool.wall': t('Wall', 'Draws the walls people cannot pass. Draw the outer shell first and close it: only a closed outline has an inside and an outside. Walls snap to corners, to each other and to round angles; tap the last point again to stop a chain.', 'draw'),
  'tool.room': t('Room', 'Four walls at once, from one drag. The fastest way to lay out a building of rectangular rooms.', 'draw'),
  'tool.door': t('Door', 'An opening in a wall that people can pass, with a clear width. A door in an inside wall is a passage between rooms; only a door in the outer wall can become an exit. Slide it along its wall with Select. People cannot pass a window.', 'draw'),
  'tool.furniture': t('Furniture', 'Anything fixed that people must walk round: desks, benches, rows of seats, counters. It narrows the way and slows the crowd.', 'draw'),
  'tool.stairs': t('Stairs', 'Floor that people can cross, but slowly: stairs, ramps, rows of fixed seats.', 'draw'),
  'tool.measure': t('Measure', 'Reads distances on the plan without changing anything.', 'draw'),
  'tool.notes': t('Notes', 'Writes notes and dimension lines on the plan. They go into the report and never affect the simulation.', 'draw'),
  'tool.picture': t('Picture', 'A photo or scan of an existing floor plan, laid under the drawing so its walls can be traced.', 'draw'),
  'tool.erase': t('Eraser', 'Removes what you tap. Undo brings it back.', 'draw'),
  'tool.calibrate': t('Calibrate', 'Sets the true scale of the whole plan from one distance you know, such as a door (about 0.9 m) or a measured wall.', 'draw'),
  'tool.pan': t('Pan', 'Moves the view without touching the plan. Two fingers, Space and drag, or the trackpad do the same with any tool.', 'navigate'),
  // editor tools: people and hazards
  'tool.exit': t('Exit', 'Marks a door in the outer wall as a final way out. People walk to the exits; a building with none cannot be simulated. Tap an exit to change its width.', 'mark'),
  'tool.area': t('Area', 'Where people are when the alarm sounds, and how many. Areas only decide where people start, and must not overlap.', 'mark'),
  'tool.hotspot': t('Hotspot', 'A point where people gather, densest at the centre: a stall, a stage, the door of a ride.', 'mark'),
  'tool.fire': t('Fire', 'Where a fire starts. It grows; people go round it, smoke slows them, and the results say who was harmed.', 'mark'),
  'tool.block': t('Block exit', 'Closes an exit from a chosen time, as a locked door or smoke would. Tap the exit again to change or remove the block.', 'mark'),
  'tool.nogo': t('Hazard zone', 'Floor that closes, slows people or becomes dangerous at a time you choose: a flooded corridor, a collapsed stair. Tap a zone to edit it.', 'mark'),
  'tool.assembly': t('Assembly', 'The place outside where people gather once they are out. The results report how long it takes everyone to reach it. Tap one to rename it or set how many it holds.', 'mark'),

  // the simulation and its results
  'sim.trials': t('Trials', 'The same evacuation run many times with a different crowd each time: who stands where, how fast each person walks, how quickly each reacts. The run stops early once the answer has settled.', 'results'),
  'sim.p50': t('Usual time', 'The typical time until the last person is out: half of the simulated evacuations finish sooner, half later.', 'results'),
  'sim.p95': t('Worst case', 'The time by which the last person is out in 95 of 100 simulated evacuations. Plan for this one.', 'results'),
  'results.whatif': t('What if…', 'Tests one change against the same crowds as the original, so the difference is the change and not chance. Keep change adopts it.', 'results'),
  'results.tab.time': t('Over time', 'How many people are out as the evacuation goes on, for everyone or by exit, area, kind of person or room.', 'results'),
  'results.tab.doors': t('Doors', 'How many people each door passed per second, against what it can pass. A door at its limit is where a queue forms.', 'results'),
  'results.tab.maps': t('Maps', 'Where on the plan crowds got thick, people waited, or smoke reached. Over 4.7 people per square metre a crowd can no longer move safely.', 'results'),
  'results.tab.replay': t('Replay', 'The usual run or the worst case, played back person by person, to see how a queue builds.', 'results'),
  'results.tab.tables': t('Tables', 'Every figure behind the charts, sortable, for checking or copying.', 'results'),
  'results.files': t('Files', 'The result as files for a spreadsheet or for other evacuation tools.', 'results'),

  // settings
  'setting.textScale': t('Text size', 'Makes all text larger. Use the zoom buttons to enlarge a plan.', 'settings'),
  'setting.highContrast': t('High contrast', 'Black on white with thicker outlines, for bright sunlight or low vision.', 'settings'),
  'setting.colourBlind': t('Colour-blind-safe colours', 'Shows danger in orange and safe in blue, instead of red and green.', 'settings'),
  'setting.reducedMotion': t('Reduce motion', 'Turns off animation. On from the start if your device already asks for it.', 'settings'),
  'setting.largeTargets': t('Larger touch targets', 'Makes buttons and fields taller, so they are easier to hit.', 'settings'),
} as const satisfies Record<string, HelpTopic>;

export type TopicId = keyof typeof HELP_TOPICS;

export const topicOf = (id: TopicId): HelpTopic => HELP_TOPICS[id];
export const isTopic = (id: string): id is TopicId => Object.prototype.hasOwnProperty.call(HELP_TOPICS, id);
