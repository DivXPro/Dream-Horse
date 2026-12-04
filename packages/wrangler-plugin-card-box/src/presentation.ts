export const style = `
[data-card-box] {
  position: absolute;
  inset: 0;
  overflow: hidden;
  isolation: isolate;
  pointer-events: none;
  color: #f8e1aa;
  background: radial-gradient(ellipse at 51% 40%, rgb(145 90 57 / .17), rgb(19 7 6 / .40) 91%);
  font-family: Georgia, "Songti SC", serif;
  user-select: none;
}
[data-card-box] canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  filter: drop-shadow(0 10px 13px rgb(8 2 2 / .63));
}
[data-card-box] button {
  position: absolute;
  appearance: none;
  -webkit-appearance: none;
  border: 0;
  padding: 0;
  background: transparent;
  border-radius: 8px;
  outline: none;
  touch-action: none;
}
[data-card-box] button::-moz-focus-inner { border: 0; padding: 0; }
[data-card-box] button:enabled,
[data-card-box] button:focus,
[data-card-box] button:hover,
[data-card-box] button:active { outline: none; box-shadow: none; }
[data-card-box] button:enabled { cursor: pointer; }
[data-card-box] [data-card-box-card]:enabled { cursor: grab; }
[data-card-box] [data-card-box-card][data-grabbed="true"] { cursor: grabbing; }
[data-card-box] button:focus-visible { outline: 2px solid #ffebba; outline-offset: 2px; }
[data-card-box-hint] {
  position: absolute;
  top: 7%;
  left: 50%;
  transform: translateX(-50%);
  color: #f0d3a1;
  font-size: clamp(11px, 2.9cqh, 16px);
  letter-spacing: .15em;
  white-space: nowrap;
  text-shadow: 0 1px 6px #140706;
}
[data-card-box] { container-type: size; }
[data-card-box-face] {
  position: absolute;
  display: grid;
  align-items: end;
  justify-items: center;
  box-sizing: border-box;
  padding: 0 .25em 7%;
  font-size: clamp(10px, 3.45cqh, 24px);
  letter-spacing: .13em;
  line-height: 1;
  color: #ffe7ad;
  text-align: center;
  text-shadow: 0 1px 4px #1a0704;
}
`

type Bounds = { left: number; top: number; width: number; height: number }

export function position(element: HTMLElement, bounds: Bounds) {
  element.style.left = `${bounds.left}px`
  element.style.top = `${bounds.top}px`
  element.style.width = `${bounds.width}px`
  element.style.height = `${bounds.height}px`
}
