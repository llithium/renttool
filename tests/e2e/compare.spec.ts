import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const SLC = 'Salt Lake City, UT';

const town = (city: string, lat: number, lng: number, miles: number, minutes: number) => ({
  label: `${city}, UT`,
  city,
  state: 'UT',
  lat,
  lng,
  miles,
  minutes,
  pop: 50_000
});

/** Two towns picked for one saved job, and Boise and San Francisco on their own. */
function compareLink(): string {
  const search = new URLSearchParams({ salary: '58000' });
  search.append(
    'saved-job',
    JSON.stringify({
      id: 'slcjob',
      label: '222 S Main St, Salt Lake City, Utah',
      place: SLC,
      lat: 40.7634,
      lng: -111.8911,
      drive: 30,
      traffic: 'none',
      salary: 58_000
    })
  );
  for (const name of ['Murray, UT', 'Sandy, UT']) {
    search.append('compare', name);
    search.append('compare-job', JSON.stringify({ name, job: 'slcjob' }));
  }
  for (const name of ['San Francisco, CA', 'Boise, ID']) search.append('compare', name);
  return `/compare?${search}`;
}

async function openCompare(page: Page) {
  await page.goto(compareLink());
  await page.waitForFunction(() => document.querySelector('main')?.dataset.hydrated === 'true');
  await expect(page.getByTestId('table-card')).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Drive', exact: true })).toBeVisible();
  await settled(page);
}

async function settled(page: Page) {
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running')
  );
}

async function expectAccessible(page: Page) {
  await settled(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(
    0
  );
}

test.beforeEach(async ({ page }) => {
  await page.route('https://en.wikipedia.org/w/api.php**', (route) =>
    route.fulfill({ json: { query: { pages: [] } } })
  );
  await page.route('https://images.unsplash.com/**', (route) => route.abort());
  await page.route(/^https:\/\/(upload|thumb)\.wikimedia\.org\//, (route) => route.abort());
  await page.route('**/api/commute-towns**', (route) =>
    route.fulfill({
      json: {
        towns: [town('Murray', 40.66, -111.89, 7.6, 14), town('Sandy', 40.52, -111.86, 16.8, 26)],
        maximum: 30,
        searched: 40,
        rushHour: null
      }
    })
  );
});

test('opens with each job over its towns, and follows its salary', async ({ page }) => {
  await openCompare(page);
  const tab = (name: string) => page.getByRole('button', { name, exact: true });
  const brief = page.getByTestId('decision-brief');
  const leads = page.getByTestId('table-lead');
  await expect(tab('By job')).toHaveAttribute('aria-pressed', 'true');
  await expect(leads).toHaveCount(2);
  await expect(leads.nth(0)).toContainText('$58,000');
  await expect(leads.nth(1)).toHaveText('Other cities');
  await expect(brief).toHaveText(/^(Murray|Sandy) leaves the most for Salt Lake City job: /);

  // Raising the job's salary changes what its towns leave, and not the others.
  const words = (name: string) =>
    page.getByTestId('table-card').filter({ hasText: name }).locator('.pc-table-value').innerText();
  const [murray, boise] = [await words('Murray'), await words('Boise')];
  await page.getByRole('button', { name: 'Raise Salt Lake City job by $1,000' }).click();
  await expect(leads.nth(0)).toContainText('$59,000');
  expect(await words('Murray')).not.toBe(murray);
  expect(await words('Boise')).toBe(boise);

  // The same cards line up on bars and come back.
  await tab('Money left').click();
  await expect(leads).toHaveCount(0);
  await expect(page.getByTestId('table-card')).toHaveCount(4);
  await tab('By job').click();
  await expect(leads).toHaveCount(2);
});

test('sets two jobs against each other, and asks for towns when one has none', async ({ page }) => {
  const url = new URL(compareLink(), 'http://localhost');
  const job = JSON.parse(url.searchParams.get('saved-job')!);
  const denver = { ...job, id: 'denjob', label: '1801 California St, Denver', place: 'Denver, CO' };
  url.searchParams.append('saved-job', JSON.stringify(denver));
  await page.goto(url.pathname + url.search);
  const leads = page.getByTestId('table-lead');
  await expect(leads).toHaveCount(3);
  await expect(leads.nth(1).getByRole('link', { name: 'Pick towns for this job' })).toHaveAttribute(
    'href',
    /^\/commute\?/
  );

  url.searchParams.append('compare', 'Denver, CO');
  url.searchParams.append('compare-job', JSON.stringify({ name: 'Denver, CO', job: 'denjob' }));
  await page.goto(url.pathname + url.search);
  await expect(page.getByTestId('decision-brief')).toHaveText(
    /^Salt Lake City job leaves the most: .* more than Denver job in Denver\.$/
  );

  // Dragging a job brings its towns along; let go anywhere else and they all return.
  await settled(page);
  const lead = leads.nth(0).locator('.pc-table-job');
  const sandy = page
    .getByTestId('table-card')
    .filter({ hasText: 'Sandy' })
    .locator('.pc-table-card');
  const [from, onto, town] = [
    (await lead.boundingBox())!,
    (await leads.nth(1).boundingBox())!,
    (await sandy.boundingBox())!
  ];
  const dialog = page.getByRole('dialog');
  const grab = async () => {
    await page.mouse.move(from.x + 60, from.y + 24);
    await page.mouse.down();
  };
  await grab();
  await page.mouse.move(from.x + 90, from.y + 84, { steps: 6 });
  await expect.poll(async () => (await sandy.boundingBox())!.y - town.y).toBeCloseTo(60, 0);
  await page.mouse.up();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await sandy.boundingBox())!.y - town.y).toBeCloseTo(0, 0);

  // On another job, it compares the best town of each.
  await grab();
  await page.mouse.move(onto.x + 60, onto.y + 40, { steps: 10 });
  await expect(leads.nth(1)).toHaveAttribute('data-target', 'true');
  await page.mouse.up();
  await expect(dialog.getByRole('heading')).toContainText('more a month than Denver');
  await dialog.getByRole('button', { name: 'Close' }).click();

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expectAccessible(page);
  }
});

for (const width of [390, 1280])
  test(`opens the town search from a job card at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openCompare(page);
    const card = page.getByTestId('table-lead').first().locator('.pc-table-job');
    const link = card.getByRole('link', { name: 'Salt Lake City job: pick towns' });

    // The salary buttons stay on this page, and so does letting go of a dragged card.
    await card.getByRole('button', { name: /^Raise/ }).click();
    await expect(card).toContainText('$59,000');
    if (width > 760) {
      const box = (await card.boundingBox())!;
      await page.mouse.move(box.x + 60, box.y + 24);
      await page.mouse.down();
      await page.mouse.move(box.x + 90, box.y + 84, { steps: 6 });
      await page.mouse.up();
      await settled(page);
    }
    await expect(page).toHaveURL(/\/compare\?/);

    // Anywhere else on the card opens the job's own search, at its salary.
    await settled(page);
    const salary = (await card.getByText('$59,000').boundingBox())!;
    await page.mouse.click(salary.x + salary.width / 2, salary.y + salary.height / 2);
    await expect(page).toHaveURL(/\/commute\?.*salary=59000/);
    await expect(page.getByText('222 S Main St').first()).toBeVisible();

    await page.goBack();
    await link.press('Enter');
    await expect(page).toHaveURL(/\/commute\?/);
  });

test('ranks the cards by the figure you choose', async ({ page }) => {
  await openCompare(page);
  const cards = page.getByTestId('table-card');
  await expect(cards.last()).toContainText('San Francisco');

  await page.getByRole('button', { name: 'Drive', exact: true }).click();
  await expect(page.getByTestId('decision-brief')).toHaveText(
    'Murray has the shortest drive: 14 min, 12 min less than Sandy.'
  );
  await expect(cards.nth(0)).toContainText('14 min');
  await expect(cards.nth(1)).toContainText('Sandy');
  await expect(cards.nth(2)).toContainText('No job');

  await page.getByRole('button', { name: 'Per hour', exact: true }).click();
  await expect(page.getByTestId('decision-brief')).toHaveText(
    /^Murray leaves the most for your time: \$\d+\.\d\d an hour, \$\d+\.\d\d more than Sandy\..*40-hour week/
  );
  await expect(cards.nth(0)).toContainText('14 min drive');
  await expect(cards.nth(2)).toContainText('No job');

  await page.getByRole('button', { name: 'Rent', exact: true }).click();
  await expect(page.getByTestId('decision-brief')).toContainText('has the lowest rent');
  await settled(page);

  // The cards fill the first screen, and the tallest bar uses the room under them.
  const screen = page.viewportSize()!.height;
  const table = (await page.locator('.pc-table').boundingBox())!;
  expect(table.y).toBe(0);
  expect(table.height).toBeGreaterThan(screen * 0.9);

  // Every bar stands on the same floor, tallest for the dearest city.
  const bars = await cards
    .locator('.pc-table-bar')
    .evaluateAll((all) => all.map((bar) => bar.getBoundingClientRect().toJSON() as DOMRect));
  expect(new Set(bars.map((bar) => Math.round(bar.bottom))).size).toBe(1);
  expect(Math.max(...bars.map((bar) => bar.height))).toBeGreaterThan(screen * 0.2);
  expect(bars.map((bar) => bar.height)).toEqual(
    bars.map((bar) => bar.height).sort((a, b) => a - b)
  );
});

test('ranks jobs and cities by buying power', async ({ page }) => {
  const tab = page.getByRole('button', { name: 'Buying power', exact: true });
  const brief = page.getByTestId('decision-brief');
  const cards = page.getByTestId('table-card');
  await openCompare(page);
  await tab.click();
  // The job's two towns stand on one bar.
  await expect(cards).toHaveCount(3);
  await expect(cards.filter({ hasText: 'Salt Lake City job' })).toContainText('average of 2 towns');
  await expect(brief).toContainText('costs there. Each job averages its towns.');
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expectAccessible(page);
    // All six tabs fit without being cut off.
    const tabs = page.getByRole('group', { name: 'Arrange the cards' });
    expect(await tabs.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
  }

  // Picking the job compares its best town.
  await page.getByRole('button', { name: /^Compare Salt Lake City job/ }).click();
  await expect(page.getByText('Salt Lake City job is picked.')).toBeVisible();
  await page.getByRole('button', { name: /^Compare Boise, ID/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('row', { name: /at average US prices/ })).toBeVisible();
  await expect(dialog.getByRole('heading')).toContainText(/Murray|Sandy/);
  await dialog.getByRole('button', { name: 'Close' }).click();

  // So does dragging it onto a city, and that isn't taken for a pick.
  await settled(page);
  const at = async (name: string) =>
    (await cards.filter({ hasText: name }).locator('.pc-table-card').boundingBox())!;
  const [from, onto] = [await at('Salt Lake City job'), await at('San Francisco')];
  await page.mouse.move(from.x + 40, from.y + 40);
  await page.mouse.down();
  await page.mouse.move(onto.x + 40, onto.y + 40, { steps: 10 });
  await page.mouse.up();
  await expect(dialog.getByRole('heading')).toContainText('more a month than San Francisco');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('[data-testid="table-card"] [aria-pressed="true"]')).toHaveCount(0);

  const cities = ['Boise, ID', 'Denver, CO', 'Raleigh, NC', 'San Francisco, CA'];
  const search = new URLSearchParams([
    ['salary', '60000'],
    ...cities.map((name) => ['compare', name])
  ]);
  await page.goto(`/compare?${search}`);
  await page.waitForFunction(() => document.querySelector('main')?.dataset.hydrated === 'true');
  await tab.click();
  await expect(brief).toHaveText(
    /^Your money goes furthest in .*: \$[\d,]+ a month, \$\d+ more than .*adjusted for what everything else costs there\.\s*$/
  );
  await expect(cards.last()).toContainText(/San Francisco.*above average/);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expectAccessible(page);
  }
});

for (const tab of ['By job', 'Money left'])
  test(`drops one card on another to compare the two: ${tab}`, async ({ page }) => {
    await openCompare(page);
    await page.getByRole('button', { name: tab, exact: true }).click();
    await settled(page);
    const cards = page.getByTestId('table-card');
    await page.getByText('Drop one card on another').scrollIntoViewIfNeeded();
    const from = (await cards.last().locator('.pc-table-card').boundingBox())!;
    const onto = (await cards.first().locator('.pc-table-card').boundingBox())!;
    const dialog = page.getByRole('dialog');

    await page.mouse.move(from.x + 40, from.y + 40);
    await page.mouse.down();
    await page.mouse.move(from.x - 40, from.y + 20, { steps: 4 });
    await page.mouse.move(onto.x + 40, onto.y + 60, { steps: 8 });
    await expect(cards.first()).toHaveAttribute('data-target', 'true');
    await page.mouse.up();
    await expect(dialog.getByRole('heading')).toContainText('more a month than San Francisco');
    await expect(dialog).toContainText('in San Francisco would come out even');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toHaveCount(0);

    // Letting go away from the other cards puts the card back and picks nothing.
    await page.mouse.move(from.x + 40, from.y + 40);
    await page.mouse.down();
    await page.mouse.move(from.x + 50, from.y - 20, { steps: 4 });
    await page.mouse.up();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[data-testid="table-card"] [aria-pressed="true"]')).toHaveCount(0);
  });

test('compares two cards from the keyboard', async ({ page }) => {
  await openCompare(page);
  const murray = page.getByRole('button', { name: /^Compare Murray, UT/ });
  const sandy = page.getByRole('button', { name: /^Compare Sandy, UT/ });
  await murray.press('Enter');
  await expect(murray).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Murray is picked.')).toBeVisible();
  await murray.press('Escape');
  await expect(murray).toHaveAttribute('aria-pressed', 'false');

  await murray.press('Enter');
  await sandy.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('row', { name: /Drive to the job/ })).toContainText('14 min');
  // Both towns are paid by the same job, so neither can be offered more.
  await expect(dialog).not.toContainText('would come out even');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(sandy).toBeFocused();
});

for (const width of [390, 1280]) {
  test(`fits the screen and passes accessibility checks at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openCompare(page);
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Money left', exact: true }).click();
    await expectAccessible(page);
    await page.getByTestId('table-card').nth(0).click();
    await expectAccessible(page);
    await page.getByTestId('table-card').nth(1).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectAccessible(page);
  });
}
