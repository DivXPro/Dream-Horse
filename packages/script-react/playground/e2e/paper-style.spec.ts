import { expect, test } from '@playwright/test'

test('the paper sheet renders the registered pattern background', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const paper = page.getByTestId('dl-paper')
  await expect(paper.locator('.dl-scene-heading').first()).toBeVisible()

  const { backgroundImage, backgroundColor, borderRadius } = await paper.evaluate((el) => {
    const style = getComputedStyle(el)
    return {
      backgroundImage: style.backgroundImage,
      backgroundColor: style.backgroundColor,
      borderRadius: style.borderRadius,
    }
  })
  expect(backgroundImage).toContain('data:image/svg')
  expect(backgroundColor).toBe('rgb(253, 253, 251)')
  expect(borderRadius).toBe('10px')

  // The drag-handle gutter still lives inside the paper's left padding.
  const heading = paper.locator('.dl-scene-heading').first()
  await heading.hover()
  const handle = page.getByTestId('dl-block-drag-handle')
  await expect(handle).toHaveAttribute('data-visible', 'true')
  const paperBox = await paper.boundingBox()
  const handleBox = await handle.boundingBox()
  expect(handleBox!.x).toBeGreaterThanOrEqual(paperBox!.x)
})
