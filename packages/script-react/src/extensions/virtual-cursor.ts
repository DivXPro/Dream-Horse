import { Extension } from '@tiptap/core'
import { createVirtualCursor } from 'prosemirror-virtual-cursor'

export const VirtualCursorExtension = Extension.create({
  name: 'virtualCursor',
  addProseMirrorPlugins() {
    return [createVirtualCursor()]
  },
})
