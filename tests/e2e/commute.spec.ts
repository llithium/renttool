import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import rentData from '../../src/lib/data/apartment-list-rents.json' with { type: 'json' };

const RENTS = rentData.cities as Record<string, { r1: number; r2: number }>;
const dollars = (value: number) => `$${Math.round(value).toLocaleString('en-US')}`;

const JOB = {
  lat: 40.7608,
  lng: -111.891,
  label: 'Salt Palace, 100 S West Temple, Salt Lake City'
};
const towns = [
  {
    label: 'Salt Lake City, UT',
    city: 'Salt Lake City',
    state: 'UT',
    lat: 40.7608,
    lng: -111.891,
    miles: 0.4,
    minutes: 4,
    pop: 1100000
  },
  {
    label: 'Murray, UT',
    city: 'Murray',
    state: 'UT',
    lat: 40.66,
    lng: -111.89,
    miles: 7.6,
    minutes: 14,
    pop: 50000
  },
  {
    label: 'Draper, UT',
    city: 'Draper',
    state: 'UT',
    lat: 40.52,
    lng: -111.86,
    miles: 16.8,
    minutes: 26,
    pop: 51000
  }
];

async function hydrated(page: Page) {
  await page.waitForFunction(() => document.querySelector('main')?.dataset.hydrated === 'true');
}

test.beforeEach(async ({ page }) => {
  await page.route('https://en.wikipedia.org/w/api.php**', (route) =>
    route.fulfill({ json: { query: { pages: [] } } })
  );
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  await page.route('https://en.wikipedia.org/api/**', (route) =>
    route.fulfill({ status: 404, json: { type: 'not_found' } })
  );
  await page.route('**/api/nearby**', (route) => route.fulfill({ json: { nearby: [] } }));
  await page.route('**/api/commute-address', (route) =>
    route.fulfill({
      json: {
        destinations: [JOB, { lat: 40.77, lng: -111.9, label: 'Another Salt Palace, Utah' }]
      }
    })
  );
  await page.route('**/api/commute-towns**', (route) => {
    const max = Number(new URL(route.request().url()).searchParams.get('max'));
    route.fulfill({
      json: {
        towns: towns.filter((town) => town.minutes <= max),
        maximum: max,
        searched: 40,
        rushHour: {
          factor: 1.26,
          area: 'Salt Lake City-West Valley City, UT',
          source: 'Texas A&M Transportation Institute, 2025 Urban Mobility Report',
          year: 2024,
          url: 'https://mobility.tamu.edu/umr/data-and-trends/'
        }
      }
    });
  });
});

test('finds towns within a drive of a job and reads their rent against the offer', async ({
  page
}) => {
  await page.goto('/?salary=58000');
  await hydrated(page);
  await page.getByRole('link', { name: 'Search by commute' }).click();
  await expect(page).toHaveURL(/\/commute\?salary=58000$/);
  await hydrated(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Start from the job.' })).toBeVisible();

  await page.getByLabel('Job address').fill('Salt Palace');
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await page.getByRole('button', { name: JOB.label }).click();
  await expect(page.getByText(`Driving to ${JOB.label}`)).toBeVisible();

  // Rush hour is on by default: Draper's 26-minute drive becomes 33 minutes.
  await expect(
    page.getByRole('heading', { name: '2 towns within a 30-minute drive at rush hour' })
  ).toBeVisible();
  const rows = page.locator('.pc-cm-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('14 min with no traffic');
  await page.getByRole('button', { name: 'No traffic' }).click();
  await expect(page).toHaveURL(/traffic=none/);
  await expect(
    page.getByRole('heading', { name: '3 towns within a 30-minute drive', exact: true })
  ).toBeVisible();
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Salt Lake City');
  await expect(rows.first()).toContainText('4min');
  await expect(rows.first()).toContainText(dollars(RENTS['Salt Lake City, UT'].r1));
  await expect(page.getByTestId('commute-tally')).toContainText('3 towns within 30 min');
  // The search lives in the link, so it can be bookmarked.
  await expect(page).toHaveURL(/job=Salt\+Palace.*jlat=40\.7608.*jlng=-111\.891.*drive=30/);

  // Each town's Zillow link carries the same job, limit, and traffic choice.
  const zillow = rows
    .nth(1)
    .getByRole('link', { name: /^Zillow, under \$[\d,]+\s+rentals in Murray/ });
  const zillowState = async () =>
    JSON.parse(new URL((await zillow.getAttribute('href'))!).searchParams.get('searchQueryState')!);
  expect(await zillow.getAttribute('href')).toContain('https://www.zillow.com/murray-ut/rentals/');
  expect(await zillowState()).toMatchObject({
    commuteLat: JOB.lat,
    commuteLng: JOB.lng,
    filterState: {
      beds: { min: 1, max: 1 },
      comDest: { value: JOB.label },
      comMax: { value: 30 },
      comTime: { value: 'offPeak' }
    }
  });
  await page.getByRole('button', { name: 'Rush hour' }).click();
  await expect(rows).toHaveCount(2);
  expect((await zillowState()).filterState.comTime).toEqual({ value: 'rushHour' });
  await page.getByRole('button', { name: 'No traffic' }).click();
  await expect(rows).toHaveCount(3);

  // Best balance weighs rent and drive time together.
  const sortGroup = page.getByRole('group', { name: 'Sort towns' });
  await expect(sortGroup.getByRole('button')).toHaveText([
    'Shortest drive',
    'Lowest rent',
    'Best balance'
  ]);
  await sortGroup.getByRole('button', { name: 'Best balance' }).click();
  await expect(sortGroup.getByRole('button', { name: 'Best balance' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(page.getByText('Best balance counts rent and drive time equally')).toBeVisible();
  // Salt Lake City is both the cheapest and the closest, so it still leads.
  await expect(rows.first()).toContainText('Salt Lake City');
  await sortGroup.getByRole('button', { name: 'Shortest drive' }).click();

  await page.getByRole('button', { name: '15 min', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '2 towns within a 15-minute drive', exact: true })
  ).toBeVisible();

  const result = await new AxeBuilder({ page }).exclude('.leaflet-container').analyze();
  expect(result.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual(
    []
  );

  // Opening a town carries the job to its city page.
  await rows.first().getByRole('link', { name: 'Salt Lake City', exact: true }).click();
  await expect(page).toHaveURL(/\/city\?/);
  await expect(page.getByRole('heading', { level: 1, name: 'Salt Lake City' })).toBeVisible();
});

test('remembers the last job in this browser', async ({ page }) => {
  await page.goto('/commute');
  await hydrated(page);
  await page.getByLabel('Job address').fill('Salt Palace');
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await page.getByRole('button', { name: JOB.label }).click();
  await expect(page.getByRole('heading', { name: /towns within a 30-minute drive/ })).toBeVisible();

  await page.reload();
  await hydrated(page);
  await expect(page.getByLabel('Job address')).toHaveValue(JOB.label);
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByLabel('Job address')).toHaveValue('');
  await expect(page.getByText('Your towns land here.')).toBeVisible();
});

test('opens a bookmarked search in a fresh browser', async ({ page }) => {
  const params = new URLSearchParams({
    salary: '58000',
    job: JOB.label,
    jlat: String(JOB.lat),
    jlng: String(JOB.lng),
    drive: '15'
  });
  await page.goto(`/commute?${params}`);
  await hydrated(page);
  await expect(page.getByLabel('Job address')).toHaveValue(JOB.label);
  await expect(page.getByRole('button', { name: '15 min', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  // At rush hour Murray's 14 minutes becomes 18, over the 15-minute limit.
  await expect(
    page.getByRole('heading', { name: '1 town within a 15-minute drive at rush hour' })
  ).toBeVisible();
  await page.getByRole('button', { name: '45 min', exact: true }).click();
  await expect(page).toHaveURL(/drive=45/);
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page).toHaveURL(/\/commute\?salary=58000$/);
});

test('offers a retry when driving times are unavailable', async ({ page }) => {
  await page.route('**/api/commute-towns**', (route) => route.fulfill({ status: 502, json: {} }));
  await page.goto('/commute');
  await hydrated(page);
  await page.getByLabel('Job address').fill('Salt Palace');
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await page.getByRole('button', { name: JOB.label }).click();
  await expect(page.getByText('Driving times are unavailable right now.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('saves a job and compares the towns picked for it', async ({ page }) => {
  const params = new URLSearchParams({
    salary: '58000',
    job: JOB.label,
    jlat: String(JOB.lat),
    jlng: String(JOB.lng),
    drive: '30'
  });
  await page.goto(`/commute?${params}`);
  await hydrated(page);
  await expect(page.locator('.pc-cm-row')).toHaveCount(2);
  await page.getByRole('button', { name: 'Save this job' }).click();
  await expect(page.getByTestId('save-job')).toContainText('Saved as Salt Lake City job');
  await page.getByRole('button', { name: 'Add Murray, UT to Salt Lake City job' }).click();
  await expect(
    page.getByRole('button', { name: 'Remove Murray, UT from comparison' })
  ).toBeVisible();

  await page.getByRole('link', { name: 'See it in Compare' }).click();
  await expect(page).toHaveURL(/\/compare\?.*saved-job=/);
  await hydrated(page);
  await expect(
    page.getByRole('heading', { level: 1, name: "One job, and where you'd live" })
  ).toBeVisible();
  const rack = page.getByTestId('job-rack');
  await expect(rack.getByRole('heading', { name: 'Salt Lake City job' })).toBeVisible();
  // At rush hour Draper's 26 minutes becomes 33, past the 30-minute limit.
  await expect(rack.getByTestId('job-count')).toContainText('2 towns within 30 min');
  await expect(rack.getByTestId('rack-drive')).toHaveText('18 min drive');
  await expect(page.getByTestId('job-table')).toContainText('Murray, 18 min');

  // A job can be renamed; the name rides in the link.
  await rack.getByRole('button', { name: 'Rename the Salt Lake City job' }).click();
  await rack.getByLabel('Job name').fill('Convention center offer');
  await rack.getByLabel('Job name').press('Enter');
  await expect(rack.getByRole('heading', { name: 'Convention center offer' })).toBeVisible();
  await expect(page).toHaveURL(/Convention\+center\+offer/);

  // The job's salary is every picked town's salary.
  await rack.getByLabel('Salary for the Convention center offer').fill('70000');
  await expect(page).toHaveURL(/%22salary%22%3A70000/);
  await expect(rack.getByTestId('rack-card')).toContainText('$70,000');

  // The link alone brings the job and its town back.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await hydrated(page);
  await expect(page.getByTestId('job-rack').getByTestId('rack-card')).toContainText('Murray');

  // The job's card fades in, so its text is faint until it has landed.
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running')
  );
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual(
    []
  );

  // Removing the job keeps Murray as an ordinary city.
  await expect(
    page.getByTestId('job-rack').getByRole('heading', { name: 'Convention center offer' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Remove the Convention center offer' }).click();
  await expect(page.getByTestId('job-rack')).toHaveCount(0);
  await expect(page.getByTestId('rack-card')).toContainText('Murray');
  await expect(page).not.toHaveURL(/saved-job/);
});
