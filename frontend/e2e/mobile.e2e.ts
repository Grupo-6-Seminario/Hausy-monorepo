import { expect, test, type Page } from '@playwright/test';

import { factsFixture } from '../lib/eligibility-facts.fixture';

// Deliberately fixed UI fixtures; these tests do not claim backend/model quality.
const listings = Array.from({ length: 10 }, (_, index) => ({
  id: 101 + index,
  rank: index + 1,
  source: 'zonaprop',
  url: `https://www.zonaprop.com.ar/${101 + index}`,
  neighborhood: 'palermo',
  address: `Humboldt ${1900 + index * 100}`,
  price: { amount: 650000, currency: 'ARS' },
  expenses: { amount: 110000, currency: 'ARS' },
  rooms: 2,
  bedrooms: 1,
  bathrooms: 1,
  total_area_m2: 50,
  eligibility: { state: 'unknown' },
}));

test.beforeEach(async ({ page }, info) => {
  test.skip(
    info.project.name !== 'mobile',
    'The sheet and the menu are the phone layout',
  );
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
        reply: `Encontré 10 en Palermo. El #1 es el más luminoso.\n\n${'Detalle de cada opción. '.repeat(40)}`,
        listings,
        requirements: [
          { type: 'max_rooms', value: '2' },
          { type: 'min_rooms', value: '2' },
          { type: 'neighborhood', value: 'palermo' },
        ],
      },
    }),
  );
});

async function search(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() =>
    Object.keys(document.querySelector('.query-form') ?? {}).some((key) =>
      key.startsWith('__reactProps'),
    ),
  );
  await page.getByRole('textbox').fill('2 ambientes en Palermo');
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();
  await expect(page.locator('#propiedad-10')).toBeAttached();
}

// The sheet panel's translateY, once it stops moving.
async function settledY(page: Page) {
  let last = Number.NaN;
  await expect
    .poll(async () => {
      const y = await panelY(page);
      const still = Math.abs(y - last) < 0.5;
      last = y;
      return still;
    })
    .toBe(true);
  return last;
}

function panelY(page: Page) {
  return page
    .locator('.sheet-panel')
    .evaluate((panel) => new DOMMatrix(getComputedStyle(panel).transform).m42);
}

// Drags the handle by `dy` px over `ms`, in steps, and releases.
async function drag(page: Page, dy: number, ms: number, release = true) {
  const box = await page.locator('.sheet-grab').boundingBox();
  if (!box) throw new Error('no handle');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x, y + (dy * i) / steps);
    await page.waitForTimeout(ms / steps);
  }
  if (release) await page.mouse.up();
}

const cycle = (page: Page) =>
  page.getByRole('button', { name: /la conversación$/ });

test('the conversation sheet follows the finger, flicks between snaps and can be caught', async ({
  page,
}, info) => {
  await search(page);
  const peek = await settledY(page);
  // Results are the page; the peek shows the last line and the composer.
  await expect(cycle(page)).toHaveAccessibleName('Ver la conversación');
  await expect(page.locator('.sheet-status')).toContainText(
    'Encontré 10 en Palermo',
  );
  await expect(page.getByRole('textbox')).toBeInViewport();
  expect(peek).toBeGreaterThan(300);

  // While held it is the finger: 1:1, no easing.
  await drag(page, -120, 240, false);
  expect(Math.round(await panelY(page))).toBe(Math.round(peek - 120));
  // Slow release: the nearest snap, half.
  await page.mouse.up();
  const half = await settledY(page);
  await expect(cycle(page)).toHaveAccessibleName('Bajar la conversación');
  expect(half).toBeLessThan(peek);
  await page.screenshot({ path: info.outputPath('sheet-half.png') });

  // A short fast flick up moves on to full, though half is nearer.
  await drag(page, -30, 40);
  expect(await settledY(page)).toBe(0);
  await expect(cycle(page)).toHaveAccessibleName('Bajar la conversación');

  // Past the top it resists instead of stopping.
  await drag(page, -200, 400, false);
  const pulled = await panelY(page);
  expect(pulled).toBeLessThan(0);
  expect(pulled).toBeGreaterThan(-120);
  await page.mouse.up();
  expect(await settledY(page)).toBe(0);

  // Caught mid-settle, it stays where the finger landed. The press goes in
  // from the page: real input arrives too late to find the moving handle.
  await cycle(page).click();
  await page.waitForTimeout(100);
  const caught = await page.locator('.sheet-handle').evaluate((handle) => {
    const { y } = handle.getBoundingClientRect();
    handle.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 9,
        clientY: y + 10,
      }),
    );
    return new DOMMatrix(getComputedStyle(handle.parentElement!).transform).m42;
  });
  expect(Math.abs((await settledY(page)) - caught)).toBeLessThan(2);
  expect(caught).toBeGreaterThan(0);
  expect(caught).toBeLessThan(peek);
  await page.evaluate(() =>
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 9 })),
  );
  await settledY(page);

  // The keyboard: the button raises it, Escape lowers to peek.
  await page.getByRole('textbox').focus();
  if (
    (await cycle(page).getAttribute('aria-label')) === 'Ver la conversación'
  ) {
    await cycle(page).click();
  }
  await page.getByRole('textbox').press('Escape');
  await expect(cycle(page)).toHaveAccessibleName('Ver la conversación');
  expect(Math.round(await settledY(page))).toBe(Math.round(peek));

  // The page still scrolls under the sheet.
  await page.mouse.wheel(0, 600);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
});

test('the phone header has the count and one menu that closes with Escape or outside', async ({
  page,
}, info) => {
  await search(page);
  const menuButton = page.getByRole('button', { name: 'Menú' });
  const menu = page.getByRole('navigation', { name: 'Menú' });
  await expect(
    page.getByRole('button', { name: 'Ver selección, 10 propiedades' }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Soy inmobiliaria' }),
  ).toBeHidden();

  await menuButton.click();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Ingresar' })).toBeVisible();
  await expect(menu.getByRole('button', { name: /^Tema/ })).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: info.outputPath('menu.png') });
  await menu.getByRole('link', { name: 'Ingresar' }).focus();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(menuButton).toBeFocused();

  await menuButton.click();
  await expect(menu).toBeVisible();
  await page.mouse.click(20, 300);
  await expect(menu).toBeHidden();
});

test('a tap on the handle raises and lowers the sheet, and the search folds into one line', async ({
  page,
}, info) => {
  await search(page);
  const peek = await settledY(page);

  await cycle(page).tap();
  const half = await settledY(page);
  expect(half).toBeLessThan(peek);
  await expect(cycle(page)).toHaveAccessibleName('Bajar la conversación');

  // Above the chat: the handle and one line of search, not the chips.
  const above = await page.evaluate(() => {
    const panel = document.querySelector('.sheet-panel')!;
    const log = document.querySelector('[role="log"]')!;
    return log.getBoundingClientRect().top - panel.getBoundingClientRect().top;
  });
  expect(above).toBeLessThan(110);
  const summary = page.getByRole('button', { name: /^Tu búsqueda/ });
  await expect(summary).toContainText('2 ambientes · Palermo');
  const chips = page.getByRole('list', { name: 'Criterios que estoy usando' });
  await expect(chips).not.toBeInViewport();
  await page.screenshot({ path: info.outputPath('sheet-half-folded.png') });

  // Opened in place, the chips show and the sheet stays where it was.
  await summary.tap();
  await expect(chips).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Empezar de nuevo' })).toBeVisible();
  expect(Math.round(await settledY(page))).toBe(Math.round(half));
  await page.screenshot({ path: info.outputPath('sheet-half-open.png') });

  await cycle(page).tap();
  expect(Math.round(await settledY(page))).toBe(Math.round(peek));
  await expect(cycle(page)).toHaveAccessibleName('Ver la conversación');
});

test('at 320px the header and the sheet fit without horizontal scroll', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await search(page);
  await settledY(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  for (const name of ['Ver selección, 10 propiedades', 'Menú']) {
    const box = await page.getByRole('button', { name }).boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  }
  await expect(page.getByRole('textbox')).toBeInViewport();
  expect(
    await page
      .getByRole('textbox')
      .evaluate((field) => getComputedStyle(field).fontSize),
  ).toBe('16px');
  await page.screenshot({ path: info.outputPath('sheet-320.png') });
});
