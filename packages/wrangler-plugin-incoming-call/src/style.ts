export const style = `
[data-wrangler-incoming-call] {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
[data-wrangler-incoming-call] .canvas-call-card {
  position: absolute;
  aspect-ratio: 368 / 172;
  transform: translate(-50%, -50%);
  filter: drop-shadow(0 12px 30px rgb(0 0 0 / .28));
}
[data-wrangler-incoming-call] canvas {
  display: block;
  width: 100%;
  height: 100%;
}
[data-wrangler-incoming-call] .canvas-call-heading {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
[data-wrangler-incoming-call] .canvas-call-actions {
  position: absolute;
  right: 5.98%;
  bottom: 10.47%;
  left: 5.98%;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3.8%;
  height: 27.91%;
}
[data-wrangler-incoming-call] .canvas-call-actions button {
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 2rem;
  color: transparent;
  background: transparent;
  cursor: pointer;
  pointer-events: auto;
}
[data-wrangler-incoming-call] .canvas-call-actions button:focus-visible {
  outline: 2px solid #d9fff2;
  outline-offset: 2px;
  background: rgb(216 255 244 / .08);
}
`
