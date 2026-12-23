import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import rentData from '../../src/lib/data/apartment-list-rents.json' with { type: 'json' };

const RENTS = rentData.cities as Record<string, { r1: number; r2: number }>;
const dollars = (value: number) => `$${Math.round(value).toLocaleString('en-US')}`;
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

/** A link carrying one saved job with Murray picked for it, and Boise saved on its own. */
function savedLink(): string {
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
  search.append('compare', 'Murray, UT');
  search.append('compare-job', JSON.stringify({ name: 'Murray, UT', job: 'slcjob' }));
  search.append('compare', 'Boise, ID');
  search.append('compare-salary', JSON.stringify({ name: 'Boise, ID', salary: 50_000 }));
  return `/compare?${search}`;
}

async function hydrated(page: Page) {
  await page.waitForFunction(() => document.querySelector('main')?.dataset.hydrated === 'true');
}

async function openSavedHome(page: Page) {
  await page.goto(savedLink());
  await hydrated(page);
  await page.getByRole('link', { name: 'Renttool home' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'One job, one city' })).toBeVisible();
}

async function expectAccessible(page: Page) {
  // Let the card finish turning over, so its colours are read at full strength.
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running')
  );
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(
    0
  );
}

test.beforeEach(async ({ page }) => {
  for (const url of ['https://images.unsplash.com/**', 'https://tile.openstreetmap.org/**'])
    await page.route(url, (route) => route.abort());
  await page.route(/^https:\/\/(upload|thumb)\.wikimedia\.org\//, (route) => route.abort());
  await page.route('**/api/city-suggest**', (route) =>
    route.fulfill({ json: { suggestions: [] } })
  );
  await page.route('**/api/commute-towns**', (route) =>
    route.fulfill({
      json: {
        towns: [
          town('Salt Lake City', 40.7608, -111.891, 0.4, 4),
          town('Murray', 40.66, -111.89, 7.6, 14),
          town('Draper', 40.52, -111.86, 16.8, 26)
        ],
        maximum: 30,
        searched: 40,
        rushHour: null
      }
    })
  );
});

test('moves the ceiling by dragging, by keyboard, and by typing', async ({ page }) => {
  await page.goto('/');
  await hydrated(page);
  const ceiling = page.getByRole('slider', { name: 'Rent ceiling' });
  const field = page.getByLabel('Salary offer, per year');
  const tally = page.getByTestId('ceiling-tally');
  await expect(ceiling).toBeVisible();
  // Nothing typed yet, so the map runs on an example that isn't in the field.
  await expect(tally).toContainText('fit on $58,000 a year');
  await expect(field).toHaveValue('');

  await ceiling.press('ArrowUp');
  await expect(field).toHaveValue('59,000');
  await expect(tally).toContainText('under your ceiling');

  const count = async () => Number(await tally.locator('b').innerText());
  const before = await count();
  await expect(async () => {
    const box = (await ceiling.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 60, { steps: 6 });
    await page.mouse.up();
    expect(await count()).toBeGreaterThan(before);
  }).toPass();

  await field.fill('58000');
  await expect(ceiling).toHaveAttribute('aria-valuetext', '$1,450 a month on $58,000 a year');
  await expect(page).toHaveURL(/salary=58000/);
});

test('saving a city changes the home page to what you saved, and it stays that way', async ({
  page
}) => {
  await page.goto('/?salary=58000');
  await hydrated(page);
  const search = page.getByRole('combobox', { name: 'City', exact: true });
  const option = page.getByRole('option', { name: SLC, exact: true });
  await search.fill('Salt Lake');
  await option.dispatchEvent('mousedown');
  const card = page.getByRole('group', { name: SLC });
  await expect(card).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Find your city/ })).toBeVisible();

  await search.fill('Salt Lake');
  await option.dispatchEvent('mousedown');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'One city' })).toBeVisible();
  await expect(page.getByTestId('saved-best')).toContainText('Salt Lake City leaves you');

  await page.reload();
  // Known before the page starts up, so the empty look never flashes by.
  await expect(page.locator('html')).toHaveAttribute('data-saved', 'true');
  await hydrated(page);
  await expect(page.getByRole('heading', { level: 1, name: 'One city' })).toBeVisible();

  await page.getByRole('combobox', { name: 'Add a city' }).fill('Boise');
  await page.getByRole('option', { name: 'Boise, ID', exact: true }).dispatchEvent('mousedown');
  await expect(page.getByRole('heading', { level: 1, name: 'Two cities' })).toBeVisible();

  await page.getByRole('button', { name: /^Boise/ }).click();
  await page.getByRole('group', { name: 'Boise' }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'One city' })).toBeVisible();
});

test('opens a saved job to pick towns and change its offer', async ({ page }) => {
  await openSavedHome(page);
  await page.getByRole('button', { name: /^Salt Lake City job/ }).click();
  const job = page.getByTestId('stage-job');
  const murray = job.getByRole('checkbox', { name: /Murray/ });
  const draper = job.getByRole('checkbox', { name: /Draper/ });
  await expect(murray).toBeChecked();
  await expect(job).toContainText(`14 min drive, ${dollars(RENTS['Murray, UT'].r1)} rent`);
  await expect(draper).not.toBeChecked();

  const compare = page.getByRole('link', { name: /Compare cities/ });
  await draper.check();
  await expect(compare).toContainText('3');
  await murray.uncheck();
  await expect(compare).toContainText('2');

  await page.getByRole('slider', { name: 'Offer for Salt Lake City job' }).press('PageUp');
  await expect(job).toContainText('$68,000 a year');

  await page.getByRole('navigation', { name: 'Saved places' }).getByText('All saved').click();
  await expect(job).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Salt Lake City job/ })).toContainText(
    'Draper leaves'
  );
});

test('browses the whole country with places saved, and comes back', async ({ page }) => {
  await openSavedHome(page);
  await page.getByRole('button', { name: 'See the whole country' }).click();
  await expect(page.getByRole('heading', { name: /Find your city/ })).toBeVisible();
  await page.getByRole('button', { name: 'Take me somewhere I can afford' }).click();
  await expect(page.getByTestId('stage-city')).toContainText(/to spare|at the ceiling/);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Back to your saved places' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'One job, one city' })).toBeVisible();
});

test('says so when drives around a job cannot be timed', async ({ page }) => {
  await page.route('**/api/commute-towns**', (route) =>
    route.fulfill({ status: 503, json: { error: 'Driving times are unavailable.' } })
  );
  await openSavedHome(page);
  await page.getByRole('button', { name: /^Salt Lake City job/ }).click();
  const job = page.getByTestId('stage-job');
  await expect(job.getByRole('checkbox', { name: /Murray/ })).toBeChecked();
  await expect(job.getByRole('button', { name: 'Try again' })).toBeVisible();
});

for (const width of [390, 1280]) {
  test(`saved places fit the screen and pass accessibility checks at ${width}px`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openSavedHome(page);
    await expectAccessible(page);
    await page.getByRole('button', { name: /^Salt Lake City job/ }).click();
    await expect(page.getByRole('checkbox', { name: /Draper/ })).toBeVisible();
    await expectAccessible(page);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Boise/ }).click();
    await expect(page.getByTestId('stage-city')).toBeVisible();
    await expectAccessible(page);
  });
}
