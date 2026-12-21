import { expect, type Page } from '@playwright/test'
import type { GestureHarness } from './stage-gestures.js'

const name = 'RecipeBlock'
const objectId = `model:${name}`
const outline = `panel = mesh()
  | vertex("a",0,0,0) | vertex("b",2,0,0) | vertex("c",2,1,0) | vertex("d",0,1,0)
  | polyline(["a","b","c","d"],closed=true,edges=["ab","bc","cd","da"])`
const recipe = `${outline}
result = panel | duplicate(edges=["ab","bc","cd","da"],offset=[0,0,2],prefix="top")
  | bridgeLoops(edges=["ab","bc","cd","da","topab","topbc","topcd","topda"],cuts=2,twist=-1)
  | face(vertices=["d","c","b","a"])
  | face(vertices=["topa","topb","topc","topd"]) | validate(solid=true)`
const invalidRecipe = `${outline}
result = panel | face(vertices=["a","b","c","d"]) | validate(solid=true)`

export async function checkRecipes({ page, observer, send, edit, read, commitStudio, undo, redo, reopen }: GestureHarness) {
  await edit({ type: 'executePipe', script: `part = wall(1, 1, 1, name="${name}")` })

  const objectRow = (client: Page) => client.getByRole('region', { name: '场景对象', exact: true })
    .getByText(name, { exact: true })
  for (const client of [page, observer]) await expect(objectRow(client)).toBeVisible()

  const inspect = async () => {
    const { inputHash, stats, topology, modifiers } = await send({ type: 'inspectModel', objectId, topology: true })
    expect(topology.vertices).toHaveLength(topology.totals.vertices)
    expect(topology.edges).toHaveLength(topology.totals.edges)
    expect(topology.faces).toHaveLength(topology.totals.faces)
    return { inputHash, stats, topology, modifiers }
  }
  const scriptFor = (code: string, priorEdit = '') => {
    const ops = [{ op: 'append', modifier: { id: 'op1', kind: 'recipe', enabled: true, code } }]
    return `part = object("${objectId}")\n${priorEdit}part | modeling(${JSON.stringify(JSON.stringify(ops))})`
  }
  const form = page.locator('[data-operator-form="recipe"]')
  const recipeEditor = form.locator('[data-studio-recipe]')
  const apply = recipeEditor.getByRole('button', { name: '应用', exact: true })
  async function fillRecipe(code: string) {
    await objectRow(page).click()
    await page.getByRole('button', { name: '建模', exact: true }).click()
    await page.getByRole('menuitem', { name: '高级建模', exact: true }).click()
    await recipeEditor.getByRole('textbox', { name: '脚本', exact: true }).fill(code)
  }

  const original = await inspect()
  const originalState = await read()
  const { revision } = await send({ type: 'inspect' })

  await fillRecipe(invalidRecipe)
  await apply.click()
  await expect(form.getByRole('alert')).toContainText('请检查结果是否为空')
  await recipeEditor.getByRole('button', { name: '取消', exact: true }).click()
  await expect(form).toBeHidden()
  expect(await read()).toEqual(originalState)

  const invalidScript = scriptFor(invalidRecipe, 'part | position(3, 0, 0)\n')
  await send({ type: 'validatePipe', script: invalidScript }, 'INVALID_STAGE_EDIT')
  await send({ type: 'editStage', expectedRevision: revision, operation: { type: 'executePipe', script: invalidScript } }, 'INVALID_STAGE_EDIT')
  expect(await read()).toEqual(originalState)
  expect(await inspect()).toEqual(original)
  expect((await send({ type: 'inspect' })).revision).toBe(revision)

  await fillRecipe(recipe)
  await commitStudio(() => apply.click())
  await expect(form).toBeHidden()
  const studio = await inspect()
  expect(studio.inputHash).not.toBe(original.inputHash)
  expect(studio.stats.triangles).toBe(28)
  expect(studio.topology.diagnostics.solid).toBe(true)
  expect(studio.modifiers).toEqual([{ id: 'op1', kind: 'recipe', enabled: true, code: recipe }])

  await undo()
  expect(await inspect()).toEqual(original)
  await redo()
  expect(await inspect()).toEqual(studio)
  await undo()
  expect(await inspect()).toEqual(original)

  const script = scriptFor(recipe)
  const beforeReplay = await read()
  const plan = await send({ type: 'validatePipe', script })
  expect(await read()).toEqual(beforeReplay)
  const result = await edit({ type: 'executePipe', script })
  expect(result.revision).toBe(plan.revision + 1)
  expect(await inspect()).toEqual(studio)

  await undo()
  expect(await inspect()).toEqual(original)
  await redo()
  expect(await inspect()).toEqual(studio)
  await reopen()
  for (const client of [page, observer]) await expect(objectRow(client)).toBeVisible()
  expect(await inspect()).toEqual(studio)
}
