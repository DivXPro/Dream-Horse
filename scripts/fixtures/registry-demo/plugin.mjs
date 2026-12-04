export default {
  apiVersion: 1,
  supportedTemplates: ['choice'],
  parseConfig(input) {
    const buttonLabel = input?.buttonLabel
    if (typeof buttonLabel !== 'string' || !buttonLabel.trim() || buttonLabel.length > 40) {
      throw new TypeError('Expected a button label of 1 to 40 characters.')
    }
    return { buttonLabel }
  },
  renderer: {
    mount({ container, config, choiceSlots, dispatch }) {
      const edgeId = choiceSlots?.confirm
      const button = container.ownerDocument.createElement('button')
      button.type = 'button'
      button.textContent = config.buttonLabel
      button.hidden = true
      Object.assign(button.style, {
        position: 'absolute',
        left: '50%',
        bottom: '15%',
        transform: 'translateX(-50%)',
        pointerEvents: 'auto',
        padding: '0.65rem 1rem',
        borderRadius: '0.5rem',
        color: '#17262a',
        background: '#edf9f9',
        fontWeight: '600',
        cursor: 'pointer',
      })
      const confirm = () => dispatch({ type: 'choose', edgeId })
      button.addEventListener('click', confirm)
      container.append(button)
      return {
        update(frame) {
          button.hidden = !frame.options.some((option) => option.edgeId === edgeId)
        },
        dispose() {
          button.removeEventListener('click', confirm)
          button.remove()
        },
      }
    },
  },
}
