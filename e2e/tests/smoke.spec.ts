import { expect, test } from '@playwright/test';

test('la page d’accueil charge et expose son titre', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Inventaire maison');
});

test('le manifeste et les icônes sont servis sans session', async ({ request }) => {
  const manifestResponse = await request.get('/manifest.webmanifest');
  expect(manifestResponse.status()).toBe(200);
  const manifest = await manifestResponse.json();
  expect(manifest.display).toBe('standalone');

  for (const icon of manifest.icons as { src: string }[]) {
    const response = await request.get(icon.src);
    expect(response.status(), icon.src).toBe(200);
    expect(response.headers()['content-type']).toContain('image/png');
  }
  for (const path of ['/icons/v4/apple-touch-icon.png', '/favicon.ico', '/icons/v4/icon.svg']) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
});

test('robots.txt interdit tout et les en-têtes de confidentialité et de sécurité sont présents', async ({
  request,
}) => {
  const robots = await request.get('/robots.txt');
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain('Disallow: /');

  const login = await request.get('/connexion');
  expect(login.headers()['x-robots-tag']).toContain('noindex');
  expect(login.headers()['permissions-policy']).toContain('camera=(self)');
  expect(login.headers()['permissions-policy']).toContain('microphone=()');
  expect(login.headers()['x-frame-options']).toBe('DENY');
  // A strict CSP with a fresh nonce on every page.
  const csp = login.headers()['content-security-policy'] ?? '';
  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(csp).toContain("frame-ancestors 'none'");
  const again = await request.get('/connexion');
  expect(again.headers()['content-security-policy']).not.toBe(csp);
  expect(login.headers()['x-content-type-options']).toBe('nosniff');
  expect(login.headers()['referrer-policy']).toBe('same-origin');
  expect(login.headers()['x-powered-by']).toBeUndefined();
});

test('la page expose les balises iOS et viewport-fit=cover', async ({ page }) => {
  await page.goto('/connexion');
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveCount(1);
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute(
    'content',
    'Inventaire',
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    'content',
    /viewport-fit=cover/,
  );
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  );
});
