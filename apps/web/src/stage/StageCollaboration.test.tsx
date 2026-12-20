import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SharedWorkbench, WorkbenchHandle } from '@dreamerbird/workbench'
import { afterEach, expect, test } from 'vitest'
import { DesktopCollaboration } from './StageCollaboration.js'
import {
  beginAgentCollaborationActivity,
  endAgentCollaborationActivity,
  resetAgentCollaborationActivityBus,
  setAgentCollaborationLease,
} from './agentCollaborationActivity.js'

afterEach(() => resetAgentCollaborationActivityBus())

test('P4 shows Agent collaboration without member IDs and clears it after the edit', async () => {
  const view = {
    online: true,
    visible: true,
    revision: 7,
    drafts: [],
    editing: false,
    snapshot: { scene: 'stage', incarnation: 'incarnation', revision: 7, state: {}, versions: {} },
    status: {
      self: 'self-session-id',
      canEdit: true,
      access: { modeling: true, ik: true },
      incarnation: 'incarnation',
      revision: 7,
      leases: [],
      peers: [{
        id: 'user_local',
        session: 'remote-session-id',
        type: 'human',
        selection: [],
        action: '',
      }],
    },
    targets: [{ uid: 'target-uid', key: 'Box', operations: ['position'], position: [0, 0, 0] }],
  } as unknown as ReturnType<SharedWorkbench['view']>
  const connection = {
    view: () => view,
    subscribe: () => () => {},
  } as unknown as SharedWorkbench
  const studio = {
    sceneProps: { project: undefined },
    hasTemporaryChanges: () => false,
  } as unknown as WorkbenchHandle
  const user = userEvent.setup()

  render(
    <DesktopCollaboration
      sceneUrl="/stage"
      studio={studio}
      connection={connection}
      revision={() => 7}
      disabled={false}
      onReload={() => {}}
    />,
  )

  const status = await screen.findByTestId('stage-share-p4-status')
  expect(status).toHaveTextContent('完整协作已连接')
  expect(status).toHaveTextContent('· v7')
  expect(status).not.toHaveTextContent('user_local')
  expect(status).not.toHaveTextContent('remote-session-id')
  expect(status).not.toHaveTextContent('在线成员')
  expect(status).not.toHaveTextContent('Agent 正在编辑，仍可浏览场景')
  expect(status).toHaveAttribute('data-editing', 'false')
  expect(screen.queryByTestId('stage-share-agent-status')).not.toBeInTheDocument()

  act(() => { beginAgentCollaborationActivity('stage', 'agent-edit', ['target-uid']) })
  const agentStatus = await screen.findByTestId('stage-share-agent-status')
  expect(agentStatus).toHaveTextContent('Agent 协作编辑中')
  expect(status).toHaveAttribute('data-editing', 'true')
  expect(status).not.toHaveTextContent('target-uid')

  await user.hover(agentStatus)
  await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('正在编辑：Box'))
  await user.unhover(agentStatus)

  act(() => { setAgentCollaborationLease('stage', 'agent-edit', ['target-uid']) })
  expect(agentStatus).toHaveTextContent('Agent 协作编辑中')
  act(() => { endAgentCollaborationActivity('agent-edit') })
  await waitFor(() => expect(screen.queryByTestId('stage-share-agent-status')).not.toBeInTheDocument())
  expect(status).toHaveAttribute('data-editing', 'false')
})
