import { expect, test, type Page } from '@playwright/test';

import { factsFixture } from '../lib/eligibility-facts.fixture';

// Deliberately fixed UI fixtures; these tests do not claim backend/model quality.
const attributes = [
  {
    type: 'natural_light',
    value: 'high',
    provenance: 'stated',
    evidence: 'Muy luminoso.',
  },
  {
    type: 'noise_level',
    value: 'quiet',
    provenance: 'inferred',
    evidence: 'Ubicado al contrafrente.',
  },
];
const listing = {
  id: 101,
  rank: 1,
  source: 'zonaprop',
  url: 'https://www.zonaprop.com.ar/101',
  neighborhood: 'Palermo',
  address: 'Humboldt 1900',
  operation: 'alquiler',
  price: { amount: 900, currency: 'USD' },
  expenses: { amount: 110000, currency: 'ARS' },
  rooms: 2,
  bedrooms: 1,
  bathrooms: 1,
  total_area_m2: 50,
  attributes,
  matched: attributes,
};

// These journeys skipped the Entrevista breve on an earlier visit, so it does
// not offer itself over them; e2e/situation.e2e.ts covers it.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const key = 'hausy.situation.v1';
    if (localStorage.getItem(key)) return;
    localStorage.setItem(
      key,
      JSON.stringify({ version: 1, data: null, savedAt: null, skippedAt: Date.now() }),
    );
  });
});

async function openSearch(page: Page) {
  await page.goto('/');
  // The server-rendered form can be visible before its handlers are hydrated.
  await page.waitForFunction(() =>
    Object.keys(document.querySelector('.query-form') ?? {}).some((key) =>
      key.startsWith('__reactProps'),
    ),
  );
}

// What this device kept from an earlier visit; the landing shows it and the
// first search sends it.
async function declare(page: Page, data: Record<string, string[]>) {
  await page.addInitScript((declared) => {
    localStorage.setItem(
      'hausy.situation.v1',
      JSON.stringify({ version: 1, data: declared, savedAt: Date.now(), skippedAt: null }),
    );
  }, data);
}

async function expectNoOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

test('welcome, shortlist and return to conversation remain usable', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/agent', (route) =>
    route.fulfill({
      json: {
        reply:
          '## Mi lectura\n**#1 Humboldt 1900** prioriza luz natural.\n\n## Qué falta confirmar\n- El aviso no detalla qué garantías acepta.',
        listings: [listing],
      },
    }),
  );
  await openSearch(page);
  await expect(
    page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }),
  ).toBeInViewport();
  await expectNoOverflow(page);
  await page.screenshot({
    path: info.outputPath('welcome.png'),
    animations: 'disabled',
    fullPage: true,
  });
  await page.getByRole('textbox').fill('Dos ambientes con luz y silencio en Palermo');
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();
  await expect(
    page.getByRole('heading', { name: 'Humboldt 1900', exact: true }),
  ).toBeVisible();
  const matched = page.getByRole('list', {
    name: 'Coincide con lo que pediste',
  });
  // Published quotes the ad; an interpretation says it was inferred.
  await expect(matched.getByText('«Muy luminoso.»')).toBeVisible();
  await expect(matched.getByText('inferida de')).toBeVisible();
  await expectNoOverflow(page);
  await page.screenshot({
    path: info.outputPath('results.png'),
    animations: 'disabled',
    fullPage: true,
  });
  if (info.project.name === 'mobile') {
    // The phone docks the composer under the sheet: always in reach.
    await expect(page.getByRole('textbox')).toBeInViewport();
  } else {
    await page
      .getByRole('link', { name: 'Seguir la conversación con Hausy' })
      .click();
    await expect(page.getByRole('textbox')).toBeFocused();
  }
  expect(errors).toEqual([]);
});

test('the landing offers example searches only while the empty composer has focus', async ({
  page,
}) => {
  await openSearch(page);
  const composer = page.getByRole('textbox');
  const examples = page.getByRole('group', { name: 'Consultas de ejemplo' });
  await expect(examples).toBeHidden();

  await composer.focus();
  await expect(examples).toBeVisible();
  await examples.getByRole('button', { name: 'Home office y Subte D' }).click();
  await expect(composer).toHaveValue(/cerca del Subte D/);
  await expect(composer).toBeFocused();
  await expect(examples).toBeHidden();

  await composer.fill('');
  await expect(examples).toBeVisible();
  await composer.blur();
  await expect(examples).toBeHidden();
});

test('the FAQ answers, chats about Hausy and hands a search back to the composer', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const sent: { session_id: string; questions: string[] }[] = [];
  await page.route('**/api/faq', (route) => {
    const body = route.request().postDataJSON();
    sent.push(body);
    return route.fulfill({
      json:
        sent.length === 1
          ? { reply: 'Es una garantía que contratás con una aseguradora.', kind: 'answer' }
          : { reply: 'Eso lo busco en el buscador de arriba.', kind: 'search' },
    });
  });
  await openSearch(page);
  const faq = page.getByRole('region', { name: 'Preguntas frecuentes' });

  await faq.getByRole('button', { name: '¿Qué es Hausy?' }).click();
  await expect(faq.getByText(/^Un buscador de alquileres en CABA/)).toBeVisible();

  await faq.getByRole('button', { name: '¿Tenés otra pregunta?' }).click();
  const chat = faq.getByRole('region', { name: '¿Tenés otra pregunta?' });
  const field = chat.getByRole('textbox', { name: 'Tu pregunta' });
  await expect(field).toBeFocused();
  await chat.getByRole('button', { name: '¿Qué es un seguro de caución?' }).click();
  await expect(chat.getByText('Es una garantía que contratás con una aseguradora.')).toBeVisible();
  await field.fill('Busco 2 ambientes en Palermo');
  await field.press('Enter');
  await chat.getByRole('button', { name: 'Buscar esto' }).click();

  const composer = page.getByRole('textbox', { name: '¿Qué estás buscando?' });
  await expect(composer).toHaveValue('Busco 2 ambientes en Palermo');
  await expect(composer).toBeFocused();
  expect(sent[1]).toEqual({
    session_id: sent[0].session_id,
    questions: ['¿Qué es un seguro de caución?', 'Busco 2 ambientes en Palermo'],
  });
  await expectNoOverflow(page);
  await chat.screenshot({ path: info.outputPath('faq-chat.png'), animations: 'disabled' });
  expect(errors).toEqual([]);
});

test('clarification survives reload and resumes the same search', async ({ page }, info) => {
  const question = {
    id: 'rooms-question', request: 'Busco dos habitaciones en Palermo',
    source: 'dos habitaciones', prompt: 'Cuando dijiste «dos habitaciones», ¿ambientes o dormitorios?',
    kind: 'search', choices: [{ id: 'ambientes', label: 'Dos ambientes' }, { id: 'dormitorios', label: 'Dos dormitorios' }],
  };
  let sessionID = '';
  await page.route('**/api/agent**', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { clarification: question } });
      return;
    }
    const body = JSON.parse(route.request().postData() || '{}');
    expect(body.session_id).toBeTruthy();
    if (!body.answer) {
      sessionID = body.session_id;
      await route.fulfill({ json: { clarification: question } });
    } else {
      expect(body.session_id).toBe(sessionID);
      expect(body.answer).toEqual({ question_id: 'rooms-question', selected: ['dormitorios'] });
      await route.fulfill({ json: { reply: 'Una propiedad con dos dormitorios.', listings: [listing] } });
    }
  });
  await openSearch(page);
  await page.getByRole('textbox', { name: '¿Qué estás buscando?' }).fill(question.request);
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();
  await expect(page.getByRole('heading', { name: question.prompt })).toBeVisible();
  await expect(page.locator('form.query-form')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('clarification.png'), animations: 'disabled', fullPage: true });

  await page.reload();
  await expect(page.getByRole('heading', { name: question.prompt })).toBeVisible();
  await page.getByLabel('Dos dormitorios').check();
  await page.getByRole('button', { name: 'Continuar búsqueda' }).click();
  await expect(page.getByRole('heading', { name: 'Humboldt 1900', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('clarified-results.png'), animations: 'disabled', fullPage: true });
});

test('the publication link records one intent and still opens the publication', async ({
  page,
}, info) => {
  await page.route('**/api/agent', (route) =>
    route.fulfill({ json: { reply: 'Una opción.', listings: [listing] } }),
  );

  const intents: { url: string; body: unknown }[] = [];
  await page.route('**/api/listings/*/contact-intents', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    intents.push({ url: route.request().url(), body });
    await route.fulfill({
      status: 201,
      json: { intent_id: body.intent_id, listing_id: '101', recorded: true },
    });
  });

  await openSearch(page);
  await page.getByRole('textbox').fill('Dos ambientes con luz en Palermo');
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();

  const contact = page.getByRole('link', { name: 'Ver en Zonaprop' });
  await expect(contact).toBeVisible();
  await expect(contact).toHaveAttribute('href', listing.url);
  await page
    .locator('.property-card-footer')
    .first()
    .screenshot({
      path: info.outputPath('contact-action.png'),
      animations: 'disabled',
    });

  // The link opens the publication in a new tab; the intent goes out alongside.
  const [publication] = await Promise.all([
    page.context().waitForEvent('page'),
    contact.click(),
  ]);
  await publication.close();

  await expect.poll(() => intents.length).toBe(1);
  expect(new URL(intents[0].url).pathname).toBe(
    '/api/listings/101/contact-intents',
  );
  expect(Object.keys(intents[0].body as object).sort()).toEqual([
    'intent_id',
    'source',
  ]);
  expect((intents[0].body as { source: string }).source).toBe(
    'search_result_card',
  );
  await expect(page.locator('.listing-contact-note')).toHaveText('');
  await expectNoOverflow(page);
});

test('a new turn is readable from its beginning in a long history', async ({
  page,
}) => {
  let turn = 0;
  await page.route('**/api/agent', (route) =>
    route.fulfill({
      json: {
        reply: `## Turno ${++turn}\n${'Esta opción prioriza la luz, pero falta confirmar los requisitos publicados. '.repeat(12)}\n\nFinal del turno ${turn}`,
        listings: [],
      },
    }),
  );
  await openSearch(page);
  for (let i = 1; i <= 3; i++) {
    await page.getByRole('textbox').fill('Priorizar luz natural');
    await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();
    await expect(
      page.getByRole('heading', { name: `Turno ${i}`, exact: true }),
    ).toBeAttached();
  }
  await expect
    .poll(async () => {
      const log = await page.getByRole('log').boundingBox();
      const heading = await page
        .getByRole('heading', { name: 'Turno 3', exact: true })
        .boundingBox();
      return (
        !!log &&
        !!heading &&
        heading.y >= log.y &&
        heading.y + heading.height <= log.y + log.height
      );
    })
    .toBe(true);
  await expect(
    page.getByRole('heading', { name: 'Turno 1', exact: true }),
  ).toBeAttached();
});

test('a failed request restores the query without requiring WebGPU', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'gpu', { value: undefined }),
  );
  await page.route('**/api/agent', (route) =>
    route.fulfill({
      status: 502,
      json: { error: 'No pudimos conectarnos con el agente local.' },
    }),
  );
  await openSearch(page);
  await expect(page.locator('canvas')).toHaveAttribute('data-fallback', 'true');
  await page.getByRole('textbox').fill('Busco cerca del subte');
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();
  await expect(page.getByRole('alert')).toContainText('No pudimos conectarnos');
  await expect(page.getByRole('textbox')).toHaveValue('Busco cerca del subte');
  await expectNoOverflow(page);
});

// The view-transition layers that animate during the next 1.5 s, by name.
function morphLayers(page: Page) {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const seen = new Set<string>();
        const started = performance.now();
        const look = () => {
          for (const animation of document.getAnimations()) {
            const layer = (animation.effect as KeyframeEffect | null)
              ?.pseudoElement;
            if (layer?.startsWith('::view-transition')) seen.add(layer);
          }
          if (performance.now() - started < 1500) requestAnimationFrame(look);
          else resolve([...seen]);
        };
        requestAnimationFrame(look);
      }),
  );
}

// The CSS animations that start during the next 1.5 s on page elements,
// by class, with their timing.
function pageAnimations(page: Page) {
  return page.evaluate(
    () =>
      new Promise<{ target: string; name: string; duration: number; delay: number }[]>(
        (resolve) => {
          const seen = new Map<Animation, { target: string; name: string; duration: number; delay: number }>();
          const started = performance.now();
          const look = () => {
            for (const animation of document.getAnimations()) {
              const effect = animation.effect as KeyframeEffect | null;
              if (seen.has(animation) || !(animation instanceof CSSAnimation) || effect?.pseudoElement) continue;
              const timing = effect?.getTiming();
              seen.set(animation, {
                target: (effect?.target as Element | null)?.className.toString() ?? '',
                name: animation.animationName,
                duration: Number(timing?.duration),
                delay: Number(timing?.delay),
              });
            }
            if (performance.now() - started < 1500) requestAnimationFrame(look);
            else resolve([...seen.values()]);
          };
          requestAnimationFrame(look);
        },
      ),
  );
}

test('sending fades the landing out while the workspace slides in', async ({
  page,
}, info) => {
  await page.route('**/api/agent', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.fulfill({
      json: { reply: 'Una opción.', listings: [listing] },
    });
  });
  await openSearch(page);
  await page.getByRole('textbox').fill('Dos ambientes con luz en Palermo');

  const layers = morphLayers(page);
  const animations = pageAnimations(page);
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();

  // Split: the page cross-fades. Only on a phone does one thing travel: the
  // composer, from the middle of the landing to the dock at the bottom.
  const names = await layers;
  expect(names).toEqual(
    expect.arrayContaining([
      '::view-transition-old(root)',
      '::view-transition-new(root)',
    ]),
  );
  expect(
    [...new Set(names.filter((name) => !name.includes('(root)')).map((name) => name.replace(/^.*\(|\)$/g, '')))],
  ).toEqual(info.project.name === 'mobile' ? ['composer'] : []);
  // The panel slides in for 280ms; the results fade in for 200ms after 120ms.
  // A phone has no panel column: its conversation rises as a sheet instead
  // (e2e/mobile.e2e.ts).
  expect(await animations).toEqual(
    expect.arrayContaining([
      ...(info.project.name === 'mobile'
        ? []
        : [{ target: 'conversation-surface', name: 'split-panel', duration: 280, delay: 0 }]),
      { target: 'results-section', name: 'fade-in', duration: 200, delay: 120 },
    ]),
  );
  await expect(
    page.getByRole('heading', { name: 'Humboldt 1900', exact: true }),
  ).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-morphing');
});

test('reduced motion sends without animating the view', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/agent', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.fulfill({
      json: { reply: 'Una opción.', listings: [listing] },
    });
  });
  await openSearch(page);
  await page.getByRole('textbox').fill('Dos ambientes con luz en Palermo');

  const layers = morphLayers(page);
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();

  expect(await layers).toEqual([]);
  await expect(
    page.getByRole('heading', { name: 'Humboldt 1900', exact: true }),
  ).toBeVisible();
});

test('reduced motion stays usable after resize', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSearch(page);
  for (const width of [320, 768, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }),
    ).toBeInViewport();
    await expectNoOverflow(page);
  }
});

test('sign in and sign up fit the same visual system', async ({
  page,
}, info) => {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  const hydrated = page.waitForResponse('**/api/auth/me');
  await page.goto('/ingresar');
  await hydrated;
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Ingresar', exact: true }),
  ).toBeInViewport();
  // Exercise the actual keyboard path after the session effect has started.
  await page.getByRole('tab', { name: 'Crear cuenta' }).focus();
  await page.getByRole('tab', { name: 'Crear cuenta' }).press('Enter');
  await expect(page.getByLabel('Nombre', { exact: true })).toBeVisible();
  await expectNoOverflow(page);
  await page.screenshot({
    path: info.outputPath('sign-up.png'),
    animations: 'disabled',
    fullPage: true,
  });
});

test('eligibility sections, the zero-results line and the declared qualification', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const bodies: { qualification?: Record<string, string[]> }[] = [];
  await page.route('**/api/agent', async (route) => {
    bodies.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({
      json: {
        reply: '## Mi lectura\n**#1 Humboldt 1900** acepta tu garantía.',
        qualification: { guarantee: ['propietaria'], income_band: ['2000000-3000000'] },
        listings: [
          {
            ...listing,
            rank: 1,
            eligibility: {
              state: 'eligible',
              met: [{ fact: 'guarantee', values: ['propietaria'] }],
            },
          },
          {
            ...listing,
            id: 102,
            rank: 2,
            url: 'https://www.zonaprop.com.ar/102',
            address: 'Gorriti 4800',
            eligibility: {
              state: 'conditionally_eligible',
              conditions: [
                {
                  reason: 'discretionary',
                  rule: {
                    fact: 'guarantee',
                    evidence:
                      'Garantía CABA o seguro de caución (ver cuáles permite la propietaria)',
                  },
                },
              ],
            },
          },
          {
            ...listing,
            id: 103,
            rank: 3,
            url: 'https://www.zonaprop.com.ar/103',
            address: 'Venezuela 400',
            eligibility: {
              state: 'conditionally_eligible',
              conditions: [
                {
                  reason: 'near_line',
                  threshold: 2478000,
                  rule: {
                    fact: 'income_band',
                    evidence:
                      'Recibos de sueldo que tripliquen el valor del alquiler y expensas',
                  },
                },
              ],
            },
          },
        ],
        relaxations: [{ fact: 'guarantee', value: 'caucion', count: 14 }],
      },
    });
  });

  await page.route('**/api/eligibility/facts', (route) =>
    route.fulfill({ json: { facts: factsFixture } }),
  );

  await declare(page, {
    guarantee: ['propietaria'],
    income_band: ['2000000-3000000'],
  });
  await openSearch(page);
  await page.getByRole('textbox').fill('Alquiler en Palermo');
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();

  await expect(
    page.getByRole('heading', { name: /^Calificás · \d+$/ }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: /^Con condiciones · \d+$/ }),
  ).toBeVisible();
  await expect(
    page.getByText(/ver cuáles permite la propietaria/),
  ).toBeVisible();
  // Under each badge, the reason for it in this listing's numbers.
  await expect(
    page.getByText('Cumplís lo que pide: garantía propietaria.'),
  ).toBeVisible();
  await expect(
    page.getByText('La inmobiliaria decide caso por caso si acepta tu garantía.'),
  ).toBeVisible();
  await expect(
    page.getByText(
      'Pide ingresos de $2.478.000. Tu banda llega a $3.000.000: depende de tu monto exacto.',
    ),
  ).toBeVisible();
  const meaning = page.getByText(
    'Una parte la decide la inmobiliaria o tu ingreso exacto',
  );
  await expect(meaning).toBeHidden();
  await page.getByLabel('Qué significa Con condiciones').click();
  await expect(meaning).toBeVisible();
  // The keyboard opens it too.
  await page.getByLabel('Qué significa Calificás').focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByText('Cumplís todo lo que pide el aviso'),
  ).toBeVisible();
  await expect(
    page.getByText('Si conseguís seguro de caución, vuelven 14 propiedades.'),
  ).toBeVisible();
  await expect(
    page.getByText('Garantía propietaria · $2M a $3M', { exact: true }),
  ).toBeVisible();
  expect(bodies.at(-1)?.qualification).toEqual({
    guarantee: ['propietaria'],
    income_band: ['2000000-3000000'],
  });
  await expectNoOverflow(page);
  await page.screenshot({
    path: info.outputPath('eligibility.png'),
    animations: 'disabled',
    fullPage: true,
  });

  // Found in review: editing the form without searching again changed the
  // reason under a verdict the new answers were never assessed against. Now
  // an edit searches again, and the verdicts follow what the backend assessed.
  await page.getByRole('button', { name: 'Editar' }).click();
  const interview = page.getByRole('region', { name: /\?$/ });
  await expect(
    interview.getByRole('button', { name: 'Propietaria' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await interview.getByRole('button', { name: 'Seguro de caución' }).click();
  await expect(interview.getByText('2 de 4')).toBeVisible();
  await interview.getByRole('button', { name: 'Dejar acá' }).click();
  await expect(interview).toBeHidden();
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies.at(-1)?.qualification).toEqual({
    guarantee: ['caucion'],
    income_band: ['2000000-3000000'],
  });
  await expect(
    page.getByText(
      'Pide ingresos de $2.478.000. Tu banda llega a $3.000.000: depende de tu monto exacto.',
    ),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

// Seen in the spec 006 verification: when every match was hidden by
// eligibility, the empty screen said nothing about them or how to bring them back.
test('an empty result names the listings eligibility hid and what would bring them back', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/agent', (route) =>
    route.fulfill({
      json: {
        reply: '## Mi lectura\nNo hay propiedades que puedas alquilar hoy.',
        listings: [],
        relaxations: [
          {
            fact: 'guarantee',
            value: 'caucion',
            label: 'Seguro de caución',
            count: 1,
          },
        ],
        hidden_ineligible: 1,
      },
    }),
  );
  await page.route('**/api/eligibility/facts', (route) =>
    route.fulfill({ json: { facts: factsFixture } }),
  );

  await declare(page, { guarantee: ['none'] });
  await openSearch(page);
  await page.getByRole('textbox').fill('3 ambientes en Palermo hasta 1000 dólares');
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();

  await expect(
    page.getByText(
      'Hay 1 propiedad que no te mostramos porque no cumplís sus requisitos.',
    ),
  ).toBeVisible();
  await expect(
    page.getByText('Si conseguís seguro de caución, vuelve 1 propiedad.'),
  ).toBeVisible();
  await expectNoOverflow(page);
  await page.screenshot({
    path: info.outputPath('empty-hidden.png'),
    animations: 'disabled',
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

// Spec 009: when nothing is left, the listings the searcher does not
// qualify for can be opened, by click or keyboard, each saying what it asks.
test('an empty search opens the listings that do not accept the searcher', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/agent', (route) =>
    route.fulfill({
      json: {
        reply: '## Mi lectura\nNo hay propiedades que puedas alquilar hoy.',
        listings: [],
        hidden_ineligible: 1,
        relaxations: [
          {
            fact: 'guarantee',
            value: 'caucion',
            label: 'Seguro de caución',
            count: 1,
          },
        ],
        ineligible: [
          {
            ...listing,
            address: 'Alcorta 3000',
            rank: 1,
            eligibility: {
              state: 'ineligible',
              conditions: [
                {
                  reason: 'not_met',
                  rule: {
                    fact: 'guarantee',
                    operator: 'one_of',
                    values: ['caucion'],
                    evidence: 'Requisitos: seguro de caución',
                  },
                },
              ],
            },
          },
        ],
      },
    }),
  );
  await page.route('**/api/eligibility/facts', (route) =>
    route.fulfill({ json: { facts: factsFixture } }),
  );

  await declare(page, { guarantee: ['none'] });
  await openSearch(page);
  await page
    .getByRole('textbox')
    .fill('Departamento de 3 ambientes en Palermo hasta 1000 dólares');
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();

  // The label turns from "Ver…" to "Ocultar…"; the button stays the same.
  const toggle = page.getByRole('button', {
    name: /la propiedad que no acepta tu situación$/,
  });
  await expect(toggle).toHaveText('Ver la propiedad que no acepta tu situación');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Alcorta 3000')).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath('refused-folded.png'),
    animations: 'disabled',
    fullPage: true,
  });

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const card = page.getByRole('listitem').filter({ hasText: 'Alcorta 3000' });
  await expect(card).toBeFocused();
  await expect(card.getByText('No calificás')).toBeVisible();
  await expect(card.getByText('Pide seguro de caución')).toBeVisible();
  await expectNoOverflow(page);
  await page.screenshot({
    path: info.outputPath('refused-open.png'),
    animations: 'disabled',
    fullPage: true,
  });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(card).toBeFocused();
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(errors).toEqual([]);
});

test('a price alert says why on focus or tap, and Escape hides it', async ({ page }) => {
  await page.route('**/api/agent', (route) =>
    route.fulfill({
      json: { reply: 'Una opción.', listings: [{ ...listing, price_alert: { below_median_pct: 56 } }] },
    }),
  );
  await openSearch(page);
  await page.getByRole('textbox').fill('Dos ambientes en Palermo');
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();
  const alert = page.getByRole('button', { name: 'Precio muy bajo para la zona' });
  const why = page.getByRole('tooltip');
  await expect(alert).toHaveAccessibleDescription(/^56% menos por m² que avisos parecidos en Palermo\./);
  await expect(why).toHaveCSS('opacity', '0');

  await alert.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(why).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(why).toHaveCSS('opacity', '0');

  await alert.click();
  await expect(why).toHaveCSS('opacity', '1');
  await page.mouse.click(1, 1);
  await expect(why).toHaveCSS('opacity', '0');
  await expectNoOverflow(page);
});

test('a question about one card answers in the conversation and leads back to the card', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // ResizeObserver reports a loop as a window error, never a pageerror.
  await page.addInitScript(() =>
    window.addEventListener('error', (event) => console.error(`window error: ${event.message}`)),
  );
  page.on('console', (message) => {
    if (message.text().startsWith('window error')) errors.push(message.text());
  });
  // The situation chips are the sheet's .criteria the answer hides.
  await page.route('**/api/eligibility/facts', (route) =>
    route.fulfill({ json: { facts: factsFixture } }),
  );
  const bodies: { listing_id?: string; message?: string }[] = [];
  await page.route('**/api/agent', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    bodies.push(body);
    await route.fulfill({
      json: {
        reply: body.listing_id
          ? '**USD 900 de alquiler y $110.000 de expensas.**\nEl aviso no publica un total en una sola moneda.'
          : 'Una opción en Palermo.',
        listings: [listing],
      },
    });
  });
  await openSearch(page);
  await page.getByRole('textbox').fill('Dos ambientes en Palermo');
  await page.getByRole('search').getByRole('button', { name: /^(Buscar|Sumar)$/ }).click();
  const card = page.locator('#propiedad-1');
  const ask = card.getByRole('button', { name: 'Preguntar sobre Humboldt 1900' });
  await ask.click();
  await expect(card.getByRole('textbox', { name: 'Preguntale a Hausy sobre Humboldt 1900' })).toBeFocused();
  await expectNoOverflow(page);

  await card.getByRole('button', { name: '¿Cuánto pago por mes?' }).click();
  const answer = page.getByRole('log').getByText('USD 900 de alquiler y $110.000 de expensas.');
  await expect(answer).toBeVisible();
  expect(bodies.at(-1)).toMatchObject({ listing_id: '101', message: '¿Cuánto pago por mes?' });
  await expect(ask).toBeFocused();

  const sheet = page.getByRole('button', { name: /^(Ver|Bajar) la conversación$/ });
  const back = page.getByRole('log').getByRole('button', { name: 'Volver a la propiedad' });
  if (info.project.name === 'mobile') {
    // The sheet opens to half on the answer alone: no search line, no earlier turn.
    await expect(sheet).toHaveAccessibleName('Bajar la conversación');
    await expect(page.locator('.sheet-summary')).toBeHidden();
    await expect(page.getByRole('log').getByText('Una opción en Palermo.')).toBeHidden();
    await expect(page.getByRole('log').getByRole('button', { name: 'Ver toda la conversación' })).toBeVisible();
    // The whole answer reads in the half sheet, not just the question.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const log = document.querySelector('[role="log"]');
          const reply = log?.querySelector(':scope > li:last-child .agent-reply');
          if (!log || !reply) return false;
          const view = log.getBoundingClientRect();
          const box = reply.getBoundingClientRect();
          return box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
        }),
      )
      .toBe(true);
  }
  await back.click();
  await expect(card).toBeFocused();
  await expect(card.getByText('USD 900 de alquiler y $110.000 de expensas.')).toBeVisible();
  if (info.project.name === 'mobile') {
    await expect(sheet).toHaveAccessibleName('Ver la conversación');
    await expect(page.locator('.sheet-body .criteria').first()).toBeAttached();
  }

  await card.getByRole('button', { name: 'Ver respuesta sobre Humboldt 1900' }).click();
  await expect(page.locator('.conversation-turn').last().locator('.message-agent')).toBeFocused();
  await expectNoOverflow(page);
  expect(errors).toEqual([]);
});
