# Final review fix: user resource part order

Date: 2026-11-19
Base: `fbb2bf2185cc655dde09b46e1c6a649444ed1801`

## Finding and fix

`UserMessageBody` moved a trailing chip row ahead of the rendered body when the final two message parts were chips. This broke the original order when a resource tag and later text preceded those chips. The fix removes `trailingChips` and `hoistTrailingChips`; the existing sequential flush now emits every chip row at its position in the user part loop. Resource grouping, navigation, and keys are unchanged.

## RED

Extended `resource refs > renders user context in original part order, navigates, and ignores malformed refs` with text A, a resource ref, text B, a malformed ref, a file, and a selection. Direct rendered part nodes must remain text A, resource tag, text B, chip row.

Command from `apps/web`:

```bash
NODE_OPTIONS=--no-webstorage npx vitest run src/agent/MessageList.test.tsx
```

Result before the production fix: FAIL, 1 failed / 40 passed. The first rendered node contained `note.txtTXT她轻轻推开窗。` instead of `文本 A`, directly reproducing the hoist.

## GREEN

After removing the hoist, the new regression case passed. One existing test asserted the old trailing-chip-above-text behavior; its assertion was updated to the original-part-order contract while retaining its chip rendering and selection behavior checks.

Final command from `apps/web`:

```bash
NODE_OPTIONS=--no-webstorage npx vitest run src/agent/MessageList.test.tsx src/agent/ChatPanel.test.tsx src/agent/PiChat.test.tsx
```

Result: PASS, 3 test files, 105/105 tests.

```bash
npx tsc --noEmit
```

Result: PASS, exit 0.

`git diff --check`: PASS.

Vitest initially required approval for Vite `.vite-temp` writes in the worktree; reruns with that access succeeded. No unrelated failures remain in the requested suites.

## Files

- `apps/web/src/agent/MessageList.tsx`
- `apps/web/src/agent/MessageList.test.tsx`
- `.superpowers/sdd/2026-11-18-agent-resource-tags/final-review-fix.md`
