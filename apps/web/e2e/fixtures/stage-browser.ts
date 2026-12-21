import { chromium } from '@playwright/test'

export function launchStageBrowser() {
  const executablePath = process.env.CHROMIUM_PATH
  return chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  })
}
