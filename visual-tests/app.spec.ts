import { expect, test } from '@playwright/test'
import { installVisualHost } from './host'

test('main chat desktop and narrow layout match the baseline', async ({ page }) => {
  await installVisualHost(page)
  await page.goto('/')
  await expect(page.getByText('The current behavior is preserved across the extracted boundaries.')).toBeVisible()
  await expect(page.locator('.composer-queue')).toBeVisible()
  await expect(page.locator('.composer-todo')).toBeVisible()
  await expect(page).toHaveScreenshot('main-chat-light-desktop.png')

  await page.setViewportSize({ width: 360, height: 780 })
  await expect(page).toHaveScreenshot('main-chat-light-narrow.png')
})

test('question banner remains visually and behaviorally stable', async ({ page }) => {
  await installVisualHost(page, { pendingQuestion: true })
  await page.goto('/')
  const banner = page.locator('.question-banner')
  await expect(banner).toBeVisible()
  await expect(banner).toContainText('Deployment target')
  await expect(page).toHaveScreenshot('question-banner-light-desktop.png')

  await page.getByRole('radio', { name: /Staging/ }).click()
  await expect(banner).toContainText('Release notes')
  await page.getByRole('button', { name: 'Previous question' }).click()
  await expect(banner).toContainText('Deployment target')
  await expect(page.getByRole('radio', { name: /Staging/ })).toBeChecked()
  await page.getByRole('button', { name: 'Next question' }).click()
  await expect(banner).toContainText('Release notes')
  await page.getByRole('radio', { name: /Yes/ }).check()
  await page.getByRole('button', { name: 'Reply' }).click()
  await expect.poll(() => page.evaluate(() => {
    const scope = window as unknown as { __visualMessages?: Array<Record<string, unknown>> }
    return scope.__visualMessages?.some((message) => message.type === 'question.reply') ?? false
  })).toBe(true)
})

test('provider settings views match the desktop baselines', async ({ page }) => {
  await installVisualHost(page)
  await page.goto('/')
  await expect(page.getByText('The current behavior is preserved across the extracted boundaries.')).toBeVisible()
  await page.getByRole('button', { name: 'Provider settings' }).click()
  await expect(page.getByLabel('Provider editor')).toBeVisible()
  await page.getByRole('option', { name: /OpenAI/ }).click()
  await expect(page.getByText('GPT-4.1', { exact: true }).first()).toBeVisible()
  await expect(page).toHaveScreenshot('provider-settings-quick-desktop.png')

  await page.getByRole('button', { name: 'Manage models' }).click()
  await expect(page.getByText('Models (1)')).toBeVisible()
  await expect(page).toHaveScreenshot('provider-settings-models-desktop.png')

  await page.getByRole('button', { name: 'Quick setup' }).click()
  await page.getByRole('button', { name: 'Advanced configuration' }).click()
  await expect(page.getByText('Advanced configuration', { exact: true })).toBeVisible()
  await expect(page).toHaveScreenshot('provider-settings-advanced-desktop.png')
})

test('queue editing still sends the same update request', async ({ page }) => {
  await installVisualHost(page)
  await page.goto('/')
  await expect(page.locator('.composer-queue')).toBeVisible()
  await page.getByRole('button', { name: 'Edit queued message' }).first().click()
  const editor = page.locator('.composer-queue__input')
  await editor.fill('Updated queue request')
  await editor.press('Enter')

  await expect.poll(() => page.evaluate(() => {
    const scope = window as unknown as { __visualMessages?: Array<Record<string, unknown>> }
    return scope.__visualMessages?.some((message) => {
      const payload = message.payload as Record<string, unknown> | undefined
      return message.type === 'run.queue.update'
        && payload?.id === 'queue-visual-1'
        && payload.message === 'Updated queue request'
    }) ?? false
  })).toBe(true)
})

test('main chat dark theme matches the baseline', async ({ page }) => {
  await installVisualHost(page, { theme: 'dark' })
  await page.goto('/')
  await expect(page.getByText('The current behavior is preserved across the extracted boundaries.')).toBeVisible()
  await expect(page).toHaveScreenshot('main-chat-dark-desktop.png')
})
