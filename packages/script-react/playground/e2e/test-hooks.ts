import type { Page } from '@playwright/test'

/**
 * The editor toolbar was removed from ScriptEditor; these helpers drive the
 * exact same domain commands through the playground's window test hooks (see
 * playground/src/scenarios.tsx), so the specs keep testing command semantics
 * rather than button chrome.
 */

type InsertCommand =
  | 'insertAction'
  | 'insertCharacterCue'
  | 'insertDialogue'
  | 'insertTransition'
  | 'insertSubtitle'

type HookWindow = {
  __dlGetEditor: () => { commands: Record<InsertCommand, () => void> }
  __dlCreateLocation: (name: string, pane?: 'a' | 'b') => void
}

/** Invoke a block-insertion command on the feature-film scenario's editor. */
export async function insertBlock(page: Page, command: InsertCommand) {
  // Blocks only exist once the editor instance is live — wait for one so the
  // hook getter never returns null.
  await page.locator('[data-block-type]').first().waitFor()
  await page.evaluate(
    (cmd) => (window as unknown as HookWindow).__dlGetEditor().commands[cmd as InsertCommand](),
    command,
  )
}

/** The removed toolbar's 新建地点 flow, straight through the core command. */
export async function createLocation(page: Page, name: string, pane?: 'a' | 'b') {
  await page.evaluate(
    ({ name, pane }) => (window as unknown as HookWindow).__dlCreateLocation(name, pane),
    { name, pane },
  )
}
