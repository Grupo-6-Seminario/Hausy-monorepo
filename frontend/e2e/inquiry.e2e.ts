import { expect, test, type Page } from '@playwright/test';

import { factsFixture } from '../lib/eligibility-facts.fixture';

// Deliberately fixed UI fixtures; these tests do not claim backend/model quality.
const managed = {
  id: 12,
  rank: 1,
  source: 'agency',
  url: 'https://example.com/inmobiliaria-demo/gorriti-4800',
  neighborhood: 'palermo',
  agency: 'Inmobiliaria Demo',
  address: 'Gorriti 4800, Palermo',
  managed: true,
  price: { amount: 850000, currency: 'ARS' },
  expenses: { amount: 110000, currency: 'ARS' },
  rooms: 2,
  eligibility: { state: 'eligible' },
};
const preview = {
  listing_id: '12',
  preview_revision: 'r1',
  property: 'Gorriti 4800',
  agency: 'Inmobiliaria Demo',
  name: '',
  searching: ['2 ambientes', 'Palermo'],
  eligibility: 'eligible',
  requirements: [
    {
      fact: 'guarantee',
      label: 'Garantía',
      requirement: 'Acepta seguro de caución',
      hardness: 'hard',
      declared: [],
      outcome: 'missing',
    },
  ],
};

async function openInquiry(page: Page) {
  const bodies: Record<string, unknown>[] = [];
  await page.addInitScript(() => {
    localStorage.setItem(
      'hausy.situation.v1',
      JSON.stringify({
        version: 1,
        data: null,
        savedAt: null,
        skippedAt: Date.now(),
      }),
    );
  });
  await page.route('**/api/eligibility/facts', (route) =>
    route.fulfill({ json: { facts: factsFixture } }),
  );
  await page.route('**/api/agent', (route) =>
    route.fulfill({
      json: {
        reply: 'Una opción en Palermo.',
        listings: [managed],
        requirements: [
          { type: 'min_rooms', value: '2' },
          { type: 'max_rooms', value: '2' },
          { type: 'neighborhood', value: 'palermo' },
          { type: 'max_price', value: '900000 ARS' },
        ],
      },
    }),
  );
  await page.route('**/api/listings/12/inquiries**', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    bodies.push(body);
    await route.fulfill({
      status: route.request().url().endsWith('/preview') ? 200 : 201,
      json: route.request().url().endsWith('/preview')
        ? preview
        : { ...preview, name: body.name, email: body.email },
    });
  });
  await page.goto('/');
  await page.waitForFunction(() =>
    Object.keys(document.querySelector('.query-form') ?? {}).some((key) =>
      key.startsWith('__reactProps'),
    ),
  );
  await page.getByRole('textbox').fill('2 ambientes en Palermo');
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();
  const consult = page.getByRole('button', { name: 'Consultar' });
  await consult.click();
  const dialog = page.getByRole('dialog', {
    name: 'Consulta a Inmobiliaria Demo',
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Acepta seguro de caución')).toBeVisible();
  return { bodies, consult, dialog };
}

test('the inquiry is a sheet from its edge and gives focus back on close', async ({
  page,
}, info) => {
  const { consult, dialog } = await openInquiry(page);
  // Measured once the sheet has slid in and stopped.
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await dialog.boundingBox());
      const still = now === last;
      last = now;
      return still;
    })
    .toBe(true);
  const box = await dialog.boundingBox();
  const viewport = page.viewportSize()!;
  if (viewport.width > 640) {
    // A right-side sheet, full height.
    expect(Math.round(box!.x + box!.width)).toBe(viewport.width);
    expect(Math.round(box!.width)).toBe(440);
    expect(Math.round(box!.height)).toBe(viewport.height);
  } else {
    // A full-height sheet from the bottom.
    expect(Math.round(box!.width)).toBe(viewport.width);
    expect(Math.round(box!.y + box!.height)).toBe(viewport.height);
    expect(box!.y).toBeLessThan(16);
  }
  await expect(dialog.getByText('Gorriti 4800', { exact: true })).toBeVisible();
  for (const label of ['Nombre', 'Email', 'WhatsApp']) {
    expect(
      await dialog
        .getByLabel(label)
        .evaluate((field) => getComputedStyle(field).fontSize),
    ).toBe('16px');
  }
  await page.screenshot({ path: info.outputPath('inquiry.png') });

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(consult).toBeFocused();
});

test('a sent inquiry carries the merged criteria, shows a block and marks the card', async ({
  page,
}, info) => {
  const { bodies, dialog } = await openInquiry(page);
  await dialog.getByLabel('Nombre').fill('TEST Auditoria (no responder)');
  await dialog.getByLabel('Email').fill('test@example.com');
  await dialog.getByRole('button', { name: 'Enviar consulta' }).click();

  const done = dialog.getByRole('status');
  await expect(done).toContainText('Consulta enviada a Inmobiliaria Demo');
  await expect(done).toContainText('Te responde a test@example.com');
  // One block: the success never breaks into per-line backgrounds.
  expect(await done.evaluate((el) => getComputedStyle(el).display)).toBe(
    'grid',
  );
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath('inquiry-sent.png') });
  // The agency reads the chips the searcher saw, never the budget.
  expect(bodies.at(-1)).toMatchObject({
    name: 'TEST Auditoria (no responder)',
    email: 'test@example.com',
    searching: ['2 ambientes', 'Palermo'],
  });

  await dialog.getByRole('button', { name: 'Seguir viendo' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Consultada hoy')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver aviso' })).toBeFocused();
});
