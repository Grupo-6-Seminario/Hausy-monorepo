import { expect, request, test } from '@playwright/test';

import { hydrated, listingA, ports, realtor, search } from './fixture';

// The realtor sees contacts on their catalog; reading it straight from the API
// checks that the click reached Postgres, not just that the UI reacted. The
// realtor signs in once, before the steps: sign-in hashes a password, which
// would swamp the contact step's timing.
async function contactCounter(): Promise<() => Promise<number>> {
  const api = await request.newContext({
    baseURL: `http://127.0.0.1:${ports.api}`,
  });
  const signIn = await api.post('/api/auth/sign-in', { data: realtor });
  expect(signIn.ok()).toBe(true);
  const { token } = await signIn.json();
  return async () => {
    const catalog = await api.get('/api/agency/catalog', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(catalog.ok()).toBe(true);
    const { properties } = await catalog.json();
    const listing = properties.find(
      (p: { url: string }) => p.url === listingA.url,
    );
    expect(listing).toBeDefined();
    return listing.contact_count;
  };
}

test('New searcher answers the amenities question and contacts a listing', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const contactCount = await contactCounter();
  const before = await contactCount();

  await test.step('Open the search', async () => {
    await page.goto('/');
    await hydrated(page);
  });

  await test.step('Search with amenities', async () => {
    await search(
      page,
      /¿Qué estás buscando\?/,
      'Busco alquiler en Palermo con amenities',
    );
    await expect(
      page.getByRole('heading', { name: /Cuando dijiste «con amenities»/ }),
    ).toBeVisible();
  });

  const card = page.getByRole('article').filter({ hasText: listingA.address });
  await test.step('Answer the clarification', async () => {
    await page.getByLabel('Pileta').check();
    await page.getByRole('button', { name: 'Continuar búsqueda' }).click();
    await expect(card).toBeVisible();
    // The first results offer the Entrevista breve to a new searcher.
    await page
      .getByRole('region', { name: '¿Qué garantía tenés?' })
      .getByRole('button', { name: 'Ahora no' })
      .click();
  });

  await test.step('Open the publication', async () => {
    const publication = page.waitForEvent('popup');
    // The realtor's listing reads "Ver aviso"; a portal's, "Ver en <portal>".
    await card.getByRole('link', { name: /^Ver (aviso|en )/ }).click();
    await expect(await publication).toHaveTitle('Publicación 60023997');
    await expect.poll(contactCount, { intervals: [50] }).toBe(before + 1);
  });

  expect(errors).toEqual([]);
});

test('Registered searcher declares a qualification and finds what accepts it', async ({
  page,
  browser,
}) => {
  const email = `buscador-${Date.now()}@journeys.test`;
  const password = 'journeys-searcher';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await test.step('Sign up', async () => {
    await page.goto('/ingresar');
    await page.getByRole('tab', { name: 'Crear cuenta' }).click();
    await page.getByLabel('Nombre').fill('Journeys');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Contraseña').fill(password);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await page
      .getByRole('link', { name: 'Completar mi perfil y buscar' })
      .click();
    await hydrated(page);
  });

  const summary =
    'Garantía propietaria · ingresos comprobables · sin mascotas · Más de $3M';
  await test.step('Declare the qualification', async () => {
    await page.getByRole('button', { name: 'Sumá tu garantía e ingresos' }).click();
    // One question per step; each answer moves on by itself, and the last
    // one closes the Entrevista breve.
    const step = page.getByRole('dialog');
    await step.getByRole('button', { name: 'Propietaria' }).click();
    await expect(step.getByText('2 de 4')).toBeVisible();
    await step.getByRole('button', { name: 'Sí', exact: true }).click();
    await step.getByRole('button', { name: 'Más de $3M' }).click();
    await expect(step.getByText('4 de 4')).toBeVisible();
    await step.getByRole('button', { name: 'No', exact: true }).click();
    await expect(step).toBeHidden();
    await expect(page.getByText(summary)).toBeVisible();
  });

  await test.step('Search where the qualification is accepted', async () => {
    await search(page, /¿Qué estás buscando\?/, 'Busco alquiler en Palermo');
    // The eligible card's own line, which "Calificás con condiciones" lacks.
    await expect(
      page.getByRole('article').filter({ hasText: 'Soler 5818' }),
    ).toContainText('Cumplís lo que pide');
  });

  await test.step('Open the listings that refuse it', async () => {
    await search(page, /Sumá a tu búsqueda/, 'Busco alquiler en Monserrat');
    const refused = page.getByRole('button', {
      name: 'Ver las 3 propiedades que no aceptan tu situación',
    });
    await expect(refused).toBeVisible();
    // Every Monserrat listing refuses propietaria, so none is shown yet.
    await expect(page.getByRole('article')).toHaveCount(0);
    await refused.click();
    await expect(
      page.getByRole('article').filter({ hasText: 'Moreno al 400' }),
    ).toBeVisible();
  });

  await test.step('Sign in elsewhere and keep the answers', async () => {
    // A fresh browser has nothing on the device: the answers come from the
    // account.
    const other = await browser.newContext({
      baseURL: `http://127.0.0.1:${ports.frontend}`,
    });
    try {
      const again = await other.newPage();
      await again.goto('/ingresar');
      await again.getByLabel('Email').fill(email);
      await again.getByLabel('Contraseña').fill(password);
      await again.getByRole('button', { name: 'Ingresar' }).click();
      await again
        .getByRole('link', { name: 'Completar mi perfil y buscar' })
        .click();
      await hydrated(again);
      await expect(again.getByText(summary)).toBeVisible();
    } finally {
      await other.close();
    }
  });

  expect(errors).toEqual([]);
});
