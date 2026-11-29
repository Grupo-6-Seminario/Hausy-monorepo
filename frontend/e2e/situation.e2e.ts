import { expect, test, type Page } from '@playwright/test';

import { factsFixture } from '../lib/eligibility-facts.fixture';

// Deliberately fixed UI fixtures; these tests do not claim backend/model quality.
const listing = {
  id: 101,
  rank: 1,
  source: 'zonaprop',
  url: 'https://www.zonaprop.com.ar/101',
  neighborhood: 'Palermo',
  address: 'Humboldt 1900',
  price: { amount: 650000, currency: 'ARS' },
  expenses: { amount: 110000, currency: 'ARS' },
  rooms: 2,
  bedrooms: 1,
  bathrooms: 1,
  total_area_m2: 50,
};

// Answers each turn echoing the qualification the request carried, as the
// backend does, and keeps the bodies for the test to read.
async function routeTurns(page: Page) {
  const bodies: { message?: string; qualification?: unknown }[] = [];
  await page.route('**/api/agent', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    bodies.push(body);
    await route.fulfill({
      json: {
        reply: 'Una opción en Palermo.',
        listings: [listing],
        qualification: body.qualification ?? {},
      },
    });
  });
  await page.route('**/api/eligibility/facts', (route) =>
    route.fulfill({ json: { facts: factsFixture } }),
  );
  return bodies;
}

async function search(page: Page) {
  await page.goto('/');
  // The server-rendered form can be visible before its handlers are hydrated.
  await page.waitForFunction(() =>
    Object.keys(document.querySelector('.query-form') ?? {}).some((key) =>
      key.startsWith('__reactProps'),
    ),
  );
  await page.getByRole('textbox').fill('2 ambientes en Palermo');
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();
  await expect(page.getByText('Una opción en Palermo.')).toBeVisible();
}

test('Hausy asks the situation once after the results and searches again with the answers', async ({
  page,
}, info) => {
  const bodies = await routeTurns(page);
  await search(page);

  // In the conversation on a wide screen, above the composer on a phone.
  const interview = page.getByRole('region', { name: '¿Qué garantía tenés?' });
  await expect(interview).toBeVisible();
  await expect(interview.getByText('1 de 4')).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath('interview.png') });
  await interview.getByRole('button', { name: 'Seguro de caución' }).click();
  // Each answer moves on by itself; the region is named by its question.
  const step = page.getByRole('region', { name: /\?$/ });
  await expect(step.getByText('2 de 4')).toBeVisible();
  await step.getByRole('button', { name: 'Sí', exact: true }).click();
  await step.getByRole('button', { name: '$2M a $3M' }).click();
  await expect(step.getByText('4 de 4')).toBeVisible();
  await step.getByRole('button', { name: 'Perro' }).click();

  await expect(
    page.getByText('Caución · ingresos comprobables · perro · $2M a $3M'),
  ).toBeVisible();
  await expect(step).toBeHidden();
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toMatchObject({
    message: '2 ambientes en Palermo',
    qualification: {
      guarantee: ['caucion'],
      income_documented: ['yes'],
      income_band: ['2000000-3000000'],
      pets: ['dog'],
    },
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);

  // A later visit brings it back and does not ask again.
  await search(page);
  await expect(
    page.getByText('Caución · ingresos comprobables · perro · $2M a $3M'),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: /\?$/ })).toBeHidden();
  expect(bodies[2].qualification).toEqual(bodies[1].qualification);
});

test('"Ahora no" is remembered on the next visit', async ({ page }) => {
  await routeTurns(page);
  await search(page);
  const interview = page.getByRole('region', { name: '¿Qué garantía tenés?' });
  await expect(interview).toBeVisible();
  await interview.getByRole('button', { name: 'Ahora no' }).click();
  await expect(interview).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Sumá tu garantía e ingresos' }),
  ).toBeFocused();

  await search(page);
  await expect(
    page.getByRole('button', { name: 'Sumá tu garantía e ingresos' }),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: /\?$/ })).toBeHidden();
});
