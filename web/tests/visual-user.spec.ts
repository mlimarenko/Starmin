import { translate } from '../src/i18n'
import { expect, login, test } from './native-context'

const viewports = [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'narrow', width: 320, height: 900 },
] as const

function shot(page: import('@playwright/test').Page, name: string) {
  return page.screenshot({ path: test.info().outputPath(name), fullPage: true })
}

async function expectNoPageOverflow(page: import('@playwright/test').Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(1)
}

for (const scheme of ['light', 'dark'] as const) {
  for (const viewport of viewports) {
    test(`user entry, mail, contacts and calendar ${scheme} ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      await page.goto('/sign-in')
      await shot(page, `user-sign-in-${scheme}-${viewport.name}.png`)
      await login(page)

      await page.goto('/mail')
      await expect(
        page.getByRole('heading', { name: translate('en', 'personalMail.title'), exact: true }),
      ).toBeVisible()
      await expectNoPageOverflow(page)
      await shot(page, `user-mail-${scheme}-${viewport.name}.png`)

      await page.goto('/contacts')
      await expect(
        page.getByRole('heading', { name: translate('en', 'contacts.title'), exact: true }),
      ).toBeVisible()
      await expectNoPageOverflow(page)
      await shot(page, `user-contacts-${scheme}-${viewport.name}.png`)

      await page.goto('/calendar')
      await expect(page.locator('#calendar-date')).toBeVisible()
      await expectNoPageOverflow(page)
      await shot(page, `user-calendar-${scheme}-${viewport.name}.png`)
    })
  }
}
