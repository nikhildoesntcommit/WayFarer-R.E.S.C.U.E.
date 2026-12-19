import { expect, test } from '@playwright/test';
import { buildRoom, dragWall, tapWorld, toResults, worldToPage } from './helpers';

test('editor: room tool, typed wall length, furniture rows, undo and redo, whole-room people area, warnings', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();

  // one drag makes a closed room
  await page.getByTestId('tool-room').click();
  await dragWall(page, canvas, [2, 2], [12, 9]);
  await expect(page.getByTestId('validation').locator('.ok').first()).toBeVisible();
  await expect(page.getByTestId('next')).toBeEnabled();

  // a second room sharing the first one's east wall, with a door between them
  await dragWall(page, canvas, [12, 2], [18, 9]);
  await page.getByTestId('tool-door').click();
  await tapWorld(page, canvas, 12, 5.5);
  await page.getByRole('button', { name: 'OK' }).click();
  await tapWorld(page, canvas, 18, 5.5);
  await page.getByRole('button', { name: 'OK' }).click();

  // select the south wall of the second room and type its length: the corner moves, the room stays closed
  await page.getByTestId('tool-select').click();
  await tapWorld(page, canvas, 15, 2);
  await expect(page.getByTestId('wall-inspector')).toBeVisible();
  await expect(page.getByTestId('wall-length')).toHaveValue('6.00');
  await page.getByTestId('wall-length').fill('6+2'); // an expression is a length too (EDIT-12)
  await page.getByTestId('wall-length').press('Enter');
  await expect(page.getByTestId('next')).toBeEnabled();

  // undo takes it back, redo brings it again
  await page.getByTestId('undo').click();
  await tapWorld(page, canvas, 15, 2);
  await expect(page.getByTestId('wall-length')).toHaveValue('6.00');
  await page.getByTestId('redo').click();
  await tapWorld(page, canvas, 15, 2);
  await expect(page.getByTestId('wall-length')).toHaveValue('8.00');
  await page.getByTestId('undo').click();

  // rows of desks in the first room
  await page.getByTestId('tool-furniture').click();
  await dragWall(page, canvas, [3, 3], [9, 7]);
  await page.getByLabel('Rows').fill('3');
  await page.getByLabel('Columns').fill('4');
  await page.getByRole('button', { name: 'OK' }).click();

  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/mark');
  const mark = page.getByTestId('plan-canvas');

  // fill the first room with one tap; the dialog knows its floor area and suggests a head count
  await page.getByTestId('tool-area').click();
  await page.getByTestId('shape-room').click();
  await tapWorld(page, mark, 10.5, 8);
  await expect(page.getByTestId('occupancy-presets')).toContainText('m²');
  await page.getByRole('button', { name: 'Classroom' }).click();
  const n = Number(await page.getByLabel(/People in this area/i).inputValue());
  expect(n).toBeGreaterThan(20);
  expect(n).toBeLessThan(45);
  await page.getByLabel(/People in this area/i).fill('120');
  await page.getByRole('button', { name: 'OK' }).click();

  // only one way out for 120 people: allowed, but the editor says so
  await expect(page.getByTestId('warnings')).toContainText(/only one exit/i);
  await page.getByTestId('more').click();
  await page.getByTestId('scenario').click();
  await page.getByTestId('response-drilled').check();
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByTestId('scenario')).toContainText(/Practised drill/);

  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/simulate');
  await toResults(page, 90_000);
  await expect(page.getByTestId('range')).toBeVisible();
  await page.screenshot({ path: 'test-results/screens/editor-results.png', fullPage: true });
});

test('one editor, two layers: a door is added while marking, without leaving the plan, and undo spans both layers (EDIT-02)', async ({ page }) => {
  const mark = await buildRoom(page);
  await expect(page.getByTestId('layer-people')).toHaveAttribute('aria-pressed', 'true');
  const exitRow = page.getByTestId('validation').locator('[title*="final exit(s) in the outer wall"]');
  await expect(exitRow).toHaveAttribute('title', /^2 final exit/);
  // to the building layer: same screen, the building tools
  await page.getByTestId('layer-building').click();
  await expect(page.getByTestId('tool-door')).toBeVisible();
  await expect(page.getByTestId('undo')).toBeEnabled(); // the history of the marking step is still there
  await page.getByTestId('tool-door').click();
  await tapWorld(page, mark, 2, 5.5);
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByTestId('layer-people').click();
  await expect(page.getByTestId('tool-exit')).toBeVisible();
  await expect(exitRow).toHaveAttribute('title', /^3 final exit/);
  // one undo takes it away again, from the other layer
  await page.getByTestId('tool-select').click();
  await page.getByTestId('undo').click();
  await expect(exitRow).toHaveAttribute('title', /^2 final exit/);
});

test('named history: "Undo Move wall", a list to undo back to, and the history is still there after a reload (EDIT-03)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await dragWall(page, canvas, [2, 2], [14, 2]);
  await dragWall(page, canvas, [14, 2], [14, 9]);
  await dragWall(page, canvas, [14, 9], [2, 9]);
  await dragWall(page, canvas, [2, 9], [2, 2]);
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Add wall');
  // move the bottom wall: one command, named for what it did
  await page.getByTestId('tool-select').click();
  await dragWall(page, canvas, [8, 2], [8, 1]);
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Move wall');
  await page.getByTestId('history').locator('summary').click();
  await expect(page.getByTestId('history').locator('li')).toHaveText(['Move wall', 'Add wall', 'Add wall', 'Add wall', 'Add wall']);
  await page.getByTestId('history').locator('summary').click();
  // after a reload the history is still there and still undoes
  await page.waitForTimeout(1500); // autosave and history save
  await page.reload();
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Move wall', { timeout: 10_000 });
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('redo')).toHaveAttribute('aria-label', 'Redo Move wall');
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Add wall');
  // undo back to before the second wall in one step from the list
  await page.getByTestId('history').locator('summary').click();
  await page.getByTestId('history').locator('li').nth(2).getByRole('button').click();
  await expect(page.getByTestId('history').locator('li')).toHaveCount(1);
});

test('selection: box-select furniture, shift-tap, space it evenly, duplicate, turn, mirror, select similar, delete and undo (EDIT-10)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await page.getByTestId('tool-room').click();
  await dragWall(page, canvas, [2, 2], [16, 10]);
  // three single desks
  await page.getByTestId('tool-furniture').click();
  for (const x of [4, 7, 12]) {
    await dragWall(page, canvas, [x, 5], [x + 1, 6]);
    await page.getByRole('button', { name: 'OK' }).click();
  }
  // a box drawn over them from empty floor selects all three
  await page.getByTestId('tool-select').click();
  await dragWall(page, canvas, [3, 4], [14, 7]);
  await expect(page.getByTestId('sel-count')).toHaveText('3 items selected');
  // shift-tap takes one out of the selection and puts it back
  await page.keyboard.down('Shift');
  await tapWorld(page, canvas, 12.5, 5.5);
  await expect(page.getByTestId('sel-count')).toHaveText('2 items selected');
  await tapWorld(page, canvas, 12.5, 5.5);
  await page.keyboard.up('Shift');
  await expect(page.getByTestId('sel-count')).toHaveText('3 items selected');
  await page.getByTestId('sel-distribute-x').click();
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Distribute across');
  await page.getByTestId('sel-duplicate').click();
  await expect(page.getByTestId('sel-count')).toHaveText('3 items selected'); // the copies are selected
  await page.getByTestId('sel-rotate').click();
  await page.getByTestId('sel-mirror-x').click();
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Mirror left to right');
  await page.getByTestId('sel-similar').click();
  await expect(page.getByTestId('sel-count')).toHaveText('6 items selected');
  await page.getByTestId('sel-delete').click();
  await expect(page.getByTestId('selection-actions')).toHaveCount(0);
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Delete 6 items');
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Mirror left to right');
});

test('keyboard: one key per tool, arrow keys nudge the selection, ? lists every shortcut (EDIT-20)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await page.keyboard.press('r');
  await expect(page.getByTestId('tool-room')).toHaveAttribute('aria-pressed', 'true');
  await dragWall(page, canvas, [2, 2], [12, 9]);
  await page.keyboard.press('f');
  await expect(page.getByTestId('tool-furniture')).toHaveAttribute('aria-pressed', 'true');
  await dragWall(page, canvas, [4, 4], [5, 5]);
  await page.getByRole('button', { name: 'OK' }).click();
  await page.keyboard.press('v');
  await tapWorld(page, canvas, 4.5, 4.5);
  await expect(page.getByTestId('sel-count')).toHaveText('1 item selected');
  // three presses of the right arrow move it 0.75 m (one grid step each) and are one command
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Nudge');
  await page.getByTestId('history').locator('summary').click();
  await expect(page.getByTestId('history').locator('li').first()).toHaveText('Nudge');
  await expect(page.getByTestId('history').locator('li')).toHaveCount(3); // Add room, Add furniture, Nudge
  await page.getByTestId('history').locator('summary').click();
  // the furniture is now under 5.25, 4.5 and no longer under 4.1, 4.5
  await page.keyboard.press('Escape');
  await tapWorld(page, canvas, 4.1, 4.5);
  await expect(page.getByTestId('selection-actions')).toHaveCount(0);
  await tapWorld(page, canvas, 5.4, 4.5);
  await expect(page.getByTestId('sel-count')).toHaveText('1 item selected');
  // typing in a field never switches tools
  await page.getByLabel('Plan name').fill('wall room');
  await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('plan-canvas').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('?');
  await expect(page.getByTestId('keys-sheet')).toContainText('Wall');
  await expect(page.getByTestId('keys-sheet')).toContainText('Arrow keys');
});

test('measure: straight distance, walking route, area and the walk to the nearest exit (EDIT-23)', async ({ page }) => {
  await buildRoom(page); // 12 x 7 m room with exits at (8, 2) and (14, 5.5)
  await page.getByTestId('layer-building').click();
  const canvas = page.getByTestId('plan-canvas');
  await page.keyboard.press('m');
  await tapWorld(page, canvas, 2, 2);
  await tapWorld(page, canvas, 14, 2);
  await expect(page.getByTestId('measure-readout')).toContainText('12.00 m in a straight line');
  await page.getByTestId('measure-route').click();
  await tapWorld(page, canvas, 4, 5);
  await tapWorld(page, canvas, 10, 5);
  await expect(page.getByTestId('measure-readout')).toContainText(/6\.\d\d m walking/);
  await page.getByTestId('measure-area').click();
  for (const [x, y] of [[2, 2], [14, 2], [14, 9], [2, 9], [2, 2]] as const) await tapWorld(page, canvas, x, y);
  await expect(page.getByTestId('measure-readout')).toContainText('84.0 m², perimeter 38.0 m');
  await page.getByTestId('measure-exit').click();
  await tapWorld(page, canvas, 8, 4);
  await expect(page.getByTestId('measure-readout')).toContainText(/m to Exit [AB] \(\d+\.\d s at 1\.34 m\/s/);
});

test('typed numbers: the angle and start of a wall, the position, size and turn of furniture, typed as expressions (EDIT-12)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await page.keyboard.press('r');
  await dragWall(page, canvas, [2, 2], [12, 9]);
  await page.keyboard.press('f');
  await dragWall(page, canvas, [4, 4], [5, 5]);
  await page.getByRole('button', { name: 'OK' }).click();
  await page.keyboard.press('v');
  await tapWorld(page, canvas, 4.5, 4.5);
  await expect(page.getByTestId('shape-inspector')).toBeVisible();
  await page.getByTestId('shape-x').fill('3+3');
  await page.getByTestId('shape-x').press('Enter');
  await expect(page.getByTestId('shape-x')).toHaveValue('6.00');
  await page.getByTestId('shape-w').fill('120 cm');
  await page.getByTestId('shape-w').press('Enter');
  await expect(page.getByTestId('shape-w')).toHaveValue('1.20');
  await page.getByTestId('shape-turn').fill('90');
  await page.getByTestId('shape-turn').press('Enter');
  await expect(page.getByTestId('shape-w')).toHaveValue('1.00'); // a quarter turn swaps width and depth
  await expect(page.getByTestId('shape-d')).toHaveValue('1.20');
  // nonsense goes back to the value it had
  await page.getByTestId('shape-x').fill('six');
  await page.getByTestId('shape-x').press('Enter');
  await expect(page.getByTestId('shape-x')).not.toHaveValue('six');
  // the bottom wall: its angle and where it starts
  await tapWorld(page, canvas, 7, 2);
  await expect(page.getByTestId('wall-angle')).toHaveValue(/^(0\.0|180\.0)$/);
  await page.getByTestId('wall-x').fill('1.5');
  await page.getByTestId('wall-x').press('Enter');
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Move corner');
});


test('a chain of walls can be typed: length and angle of each next wall (EDIT-12)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await tapWorld(page, canvas, 2, 2); // the chain starts here
  for (const [len, ang] of [['8', '0'], ['5', '90'], ['4+4', '180'], ['500 cm', '270']] as const) {
    await page.getByTestId('typed-length').fill(len);
    await page.getByTestId('typed-angle').fill(ang);
    await page.getByTestId('typed-add').click();
  }
  await expect(page.getByTestId('validation')).toContainText('Perimeter closed');
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Add wall');
});

test('snapping can be suspended with Alt and switched off kind by kind (EDIT-13)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  const lengthOfWallAt = async (x: number, y: number) => {
    await page.keyboard.press('v');
    await tapWorld(page, canvas, x, y);
    const v = await page.getByTestId('wall-length').inputValue();
    await page.keyboard.press('w');
    return v;
  };
  // snapping on: the grid makes it a round 5 m
  await dragWall(page, canvas, [3.07, 5.03], [8.11, 5.03]);
  expect(await lengthOfWallAt(5.5, 5)).toBe('5.00');
  // Alt held: exactly where the pointer went
  await page.keyboard.down('Alt');
  await dragWall(page, canvas, [3.07, 8.03], [8.11, 8.03]);
  await page.keyboard.up('Alt');
  expect(await lengthOfWallAt(5.5, 8.03)).not.toBe('5.00');
  // the grid switched off in the menu (and alignment, which would pull the ends onto the first wall's corners)
  await page.getByTestId('more').click();
  await page.getByTestId('snap-menu').locator('summary').click();
  await page.getByTestId('snap-grid').uncheck();
  await page.getByTestId('snap-alignment').uncheck();
  await page.getByTestId('snap-menu').locator('summary').click();
  await dragWall(page, canvas, [3.07, 11.03], [8.11, 11.03]);
  expect(await lengthOfWallAt(5.5, 11.03)).not.toBe('5.00');
});

test('walls: a wall drawn to the middle of another splits it (a T), thickness and kind, a bend (EDIT-11)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await dragWall(page, canvas, [2, 2], [12, 2]);
  await dragWall(page, canvas, [6, 2], [6, 7]); // ends on the middle part of the first wall
  // the first wall is now two: selecting its left part shows a 4 m wall
  await page.keyboard.press('v');
  await tapWorld(page, canvas, 3.5, 2);
  await expect(page.getByTestId('wall-length')).toHaveValue('4.00');
  // the stem: thicker and glazed, then bent into an arc, given a radius, and straightened
  await tapWorld(page, canvas, 6, 5);
  await page.getByTestId('wall-thickness').fill('0.3');
  await page.getByTestId('wall-thickness').press('Enter');
  await page.getByTestId('wall-kind').selectOption('glazed');
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Kind of wall');
  await page.getByTestId('wall-bend').fill('1');
  await page.getByTestId('wall-bend').press('Enter');
  await tapWorld(page, canvas, 5, 4.5);
  await expect(page.getByTestId('wall-radius')).toBeVisible();
  await page.getByTestId('wall-straighten').click();
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Straighten wall');
  // deleting the stem joins the two halves of the first wall again
  await tapWorld(page, canvas, 6, 5);
  await page.keyboard.press('Delete');
  await tapWorld(page, canvas, 3.5, 2);
  await expect(page.getByTestId('wall-length')).toHaveValue('10.00');
});

test('openings: a window, a door placed by typed offset, resized by dragging its end, drawn by its kind (EDIT-14)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await page.keyboard.press('r');
  await dragWall(page, canvas, [2, 2], [14, 9]);
  // a window in the top wall
  await page.keyboard.press('d');
  await page.getByTestId('opening-window').click();
  await tapWorld(page, canvas, 8, 9);
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Add window');
  // a hinged door in the bottom wall
  await page.getByTestId('opening-door').click();
  await tapWorld(page, canvas, 6, 2);
  await page.getByText('Kind of door, lock and capacity').click();
  await page.getByTestId('door-type').selectOption('hinged');
  await page.getByRole('button', { name: 'OK' }).click();
  // select it: type where it starts and how wide it is
  await page.keyboard.press('v');
  await tapWorld(page, canvas, 6, 2);
  await page.getByRole('button', { name: 'Cancel' }).click(); // the door's form opened too
  await expect(page.getByTestId('opening-inspector')).toBeVisible();
  await page.getByTestId('opening-width').fill('1.2');
  await page.getByTestId('opening-width').press('Enter');
  await page.getByTestId('opening-offset').fill('3');
  await page.getByTestId('opening-offset').press('Enter');
  await expect(page.getByTestId('opening-offset')).toHaveValue('3.00');
  await expect(page.getByTestId('opening-width')).toHaveValue('1.20');
  // the bottom wall runs from x = 2, so the door spans x = 5 to 6.2: drag its right end to x = 7, making it 2 m wide
  await dragWall(page, canvas, [6.2, 2], [7, 2]);
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Resize door');
  await expect(page.getByTestId('opening-width')).toHaveValue('2.00');
  // the window can be selected and made wider
  await tapWorld(page, canvas, 8, 9);
  await page.getByTestId('opening-width').fill('2');
  await page.getByTestId('opening-width').press('Enter');
  await expect(page.getByTestId('opening-width')).toHaveValue('2.00');
  await expect(page.getByTestId('window-sill')).toBeVisible();
});

test('rooms: tap the floor to name a room and give it a use; filling it with people uses both (EDIT-15)', async ({ page }) => {
  await buildRoom(page); // 12 x 7 m room, with exits; a people area already in it
  await page.getByTestId('layer-building').click();
  const canvas = page.getByTestId('plan-canvas');
  await page.keyboard.press('v');
  await tapWorld(page, canvas, 3, 3);
  await expect(page.getByTestId('room-inspector')).toBeVisible();
  await expect(page.getByTestId("room-size")).toContainText(/7\d\.\d m²/); // 12 x 7 m less the walls
  await page.getByTestId('room-name').fill('Science lab');
  await page.getByTestId('room-name').press('Enter');
  await page.getByTestId('room-use').selectOption('classroom');
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Use of room');
  // in the marking layer, the whole room as a people area takes its name and a head count from its use
  await page.getByTestId('layer-people').click();
  await page.getByTestId('tool-erase').click();
  await tapWorld(page, canvas, 7, 6); // remove the existing area so the room is free
  await page.getByTestId('tool-area').click();
  await page.getByTestId('shape-room').click();
  await tapWorld(page, canvas, 3, 3);
  await expect(page.locator('#zone-label')).toHaveValue('Science lab');
  await expect(page.getByLabel(/People in this area/i)).toHaveValue(/^(39|40)$/); // about 79 m² at 2 m² per pupil
});

test('furniture library: an auditorium of 400 seats in aisled blocks in well under a minute; a polygon fixture (EDIT-16)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await page.keyboard.press('r');
  await dragWall(page, canvas, [0, 0], [28, 16]);
  const t0 = Date.now();
  await page.keyboard.press('f');
  await dragWall(page, canvas, [2, 2], [26, 12]);
  await page.getByTestId('furn-item').selectOption('auditorium');
  await page.getByTestId('furn-blocks').fill('4');
  await page.getByTestId('furn-rows').fill('10');
  await page.getByTestId('furn-cols').fill('10');
  await expect(page.getByTestId('furn-total')).toHaveText('10 rows × 10 per row × 4 blocks = 400 seats');
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Add furniture');
  expect(Date.now() - t0).toBeLessThan(60_000);
  // the seat strips are real obstacles: select similar finds all 40 (10 rows in each of 4 blocks)
  await page.keyboard.press('v');
  await tapWorld(page, canvas, 4, 2.95); // the first row of the first block: x 2.2 to 7.2, y 2.7 to 3.2
  await page.getByTestId('sel-similar').click();
  await expect(page.getByTestId('sel-count')).toHaveText('40 items selected');
  // a polygon fixture
  await page.keyboard.press('f');
  await page.getByTestId('furn-mode-poly').click();
  for (const [x, y] of [[3, 13], [6, 13], [5, 15]] as const) await tapWorld(page, canvas, x, y);
  await page.getByTestId('furn-finish').click();
  await page.keyboard.press('v');
  await tapWorld(page, canvas, 4.6, 13.5);
  await expect(page.getByTestId('shape-inspector')).toBeVisible();
});

test('notes: text, dimension, arrow, title block and north arrow, printed with the plan in the report (EDIT-17)', async ({ page }) => {
  await buildRoom(page);
  await page.getByTestId('layer-building').click();
  const canvas = page.getByTestId('plan-canvas');
  await page.keyboard.press('n');
  await page.getByTestId('note-input').fill('Chemistry store');
  await tapWorld(page, canvas, 5, 8);
  await page.getByTestId('note-dimension').click();
  await tapWorld(page, canvas, 2, 1);
  await tapWorld(page, canvas, 14, 1);
  await page.getByTestId('note-arrow').click();
  await page.getByTestId('note-input').fill('Main exit');
  await tapWorld(page, canvas, 11, 0);
  await tapWorld(page, canvas, 8.5, 1.8);
  await page.getByTestId('note-title').click();
  await tapWorld(page, canvas, 0, 12);
  await page.getByTestId('note-north').click();
  await page.getByTestId('north-deg').fill('20');
  await page.getByTestId('north-set').click();
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Set north');
  // a note can be selected and its text changed
  await page.keyboard.press('v');
  await tapWorld(page, canvas, 5, 8);
  await page.getByTestId('note-edit').fill('Chemistry store (locked)');
  await page.getByTestId('note-edit').press('Enter');
  // run it and open the report: the plan it prints carries the notes
  await page.getByTestId('layer-people').click();
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await toResults(page, 120_000);
  await page.getByTestId('open-report').click();
  await page.waitForURL('**/report');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('share-json').click()]);
  const json = await (await import('node:fs/promises')).readFile((await download.path())!, 'utf8');
  expect(json).toContain('Chemistry store (locked)');
  expect(json).toContain('Main exit');
  expect(json).toMatch(/"northDeg":\s*20/);
  await page.locator('.report-map canvas').first().screenshot({ path: 'test-results/screens/report-notes.png' });
});

test('pictures: a phone photo of a wall-mounted plan is squared up and calibrated in three steps (EDIT-18)', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  // a 400 x 300 photo: a white sheet seen at an angle, corners at (60,40) (350,70) (330,260) (40,240), a plan drawn on it
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 400; c.height = 300;
    const g = c.getContext('2d')!;
    g.fillStyle = '#777'; g.fillRect(0, 0, 400, 300);
    g.fillStyle = '#fff';
    g.beginPath(); g.moveTo(60, 40); g.lineTo(350, 70); g.lineTo(330, 260); g.lineTo(40, 240); g.closePath(); g.fill();
    g.strokeStyle = '#000'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(90, 70); g.lineTo(310, 95); g.lineTo(295, 230); g.lineTo(75, 215); g.closePath(); g.stroke();
    return c.toDataURL('image/png').split(',')[1]!;
  });
  const file = info.outputPath('wall-plan.png');
  (await import('node:fs')).writeFileSync(file, Buffer.from(png, 'base64'));
  // step 1: the photo goes under the plan (20 m wide, so 15 m high)
  await page.keyboard.press('p');
  await page.getByTestId('picture-input').setInputFiles(file);
  await expect(page.getByTestId('picture-bar')).toBeVisible();
  await page.getByRole('button', { name: 'Fit' }).click();
  // step 2: drag the four handles from the picture's corners onto the sheet's corners, then Apply
  await page.getByTestId('picture-square').click();
  const px = (x: number, y: number): [number, number] => [(x / 400) * 20, 15 - (y / 300) * 15];
  const from: [number, number][] = [[0, 15], [20, 15], [20, 0], [0, 0]];
  const to = [px(60, 40), px(350, 70), px(330, 260), px(40, 240)];
  for (let k = 0; k < 4; k++) await dragWall(page, canvas, from[k]!, to[k]!);
  await page.getByTestId('picture-apply').click();
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Square up picture');
  // step 3: calibrate on the sheet's known width: its left and right edges, 10 m apart in reality
  await page.getByRole('button', { name: 'Fit' }).click();
  await page.keyboard.press('c');
  await page.getByTestId('more').click(); // the grid off, so the taps land where they are made
  await page.getByTestId('grid-step').click();
  await page.getByTestId('grid-step').click();
  await page.getByTestId('more').click();
  await tapWorld(page, canvas, 2.05, 7);
  await tapWorld(page, canvas, 16.4, 7);
  await page.getByLabel('Real distance (m)').fill('10');
  await page.getByRole('button', { name: 'Rescale plan' }).click();
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Rescale plan');
  await canvas.screenshot({ path: 'test-results/screens/squared.png' });
});

test('drawing checks: a gap in the outline is pointed out and closed with one tap (EDIT-22)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await dragWall(page, canvas, [2, 2], [12, 2]);
  await dragWall(page, canvas, [12, 2], [12, 8]);
  await dragWall(page, canvas, [12, 8], [2, 8]);
  await dragWall(page, canvas, [2, 8], [2, 3]); // stops 1 m short of the first corner
  await expect(page.getByTestId('validation')).toContainText('Perimeter closed');
  await page.getByTestId('drawing-checks-toggle').click();
  await expect(page.getByTestId('check-gap')).toContainText('1.00 m');
  await page.getByTestId('check-gap').getByRole('button', { name: 'Show me' }).click();
  await page.getByTestId('fix-gap').click();
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Close the gap');
  await expect(page.getByTestId('validation').locator('[title="The walls enclose a floor area."]')).toBeVisible();
  await expect(page.getByTestId('check-gap')).toHaveCount(0);
  // closed now, the room has no door yet: that is the next thing the checks point out
  await expect(page.getByTestId('check-no-door')).toContainText('A room');
});

test('a right-click on the plan opens the same menu a long press does (EDIT-19)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await page.getByTestId('tool-room').click();
  await dragWall(page, canvas, [2, 2], [10, 8]);
  await page.getByTestId('tool-furniture').click();
  await dragWall(page, canvas, [4, 4], [5, 6]);
  await page.getByRole('button', { name: 'OK' }).click();
  const f = await worldToPage(page, canvas, 4.5, 5);
  await page.mouse.click(f.x, f.y, { button: 'right' });
  await expect(page.getByTestId('context-menu')).toBeVisible();
  await page.getByTestId('menu-delete').click();
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', /^Undo Delete/);
  await expect(page.getByTestId('context-menu')).toHaveCount(0);
  // on empty floor: paste (when something is copied) and fit
  const e = await worldToPage(page, canvas, 8, 7);
  await page.mouse.click(e.x, e.y, { button: 'right' });
  await expect(page.getByTestId('menu-fit')).toBeVisible();
  await page.getByTestId('menu-close').click();
});
