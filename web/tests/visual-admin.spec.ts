import { adminLogin, adminText, expect, test } from './admin-context'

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
    test(`admin entry, tabs, catalog and bulk actions ${scheme} ${viewport.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      await page.goto('/login')
      await shot(page, `admin-sign-in-${scheme}-${viewport.name}.png`)
      await adminLogin(page, 'en')

      await page.goto('/server')
      if (viewport.width < 768) {
        await expect(
          page.getByRole('combobox', { name: adminText('en', 'server.title') }),
        ).toBeVisible()
      } else {
        await expect(page.getByRole('tab').first()).toBeVisible()
      }
      await expectNoPageOverflow(page)
      await shot(page, `admin-server-tabs-${scheme}-${viewport.name}.png`)

      await page.goto('/native-directory')
      await expect(
        page.getByRole('heading', { name: adminText('en', 'nativeDirectory.title'), exact: true }),
      ).toBeVisible()
      await expectNoPageOverflow(page)
      await shot(page, `admin-catalog-${scheme}-${viewport.name}.png`)

      await page.goto('/lists')
      if (viewport.width < 1024) {
        await page.locator('li').getByRole('checkbox').first().click()
      } else {
        await page.getByRole('checkbox', { name: adminText('en', 'common.selectAllRows') }).click()
      }
      await expect(
        page.getByRole('group', { name: adminText('en', 'common.actions'), exact: true }),
      ).toBeVisible()
      await expectNoPageOverflow(page)
      await shot(page, `admin-bulk-actions-${scheme}-${viewport.name}.png`)
    })
  }
}
