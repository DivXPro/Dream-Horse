const SCROLL_EDGE_EPSILON = 1

export function canScrollElement(element: HTMLElement): boolean {
  return element.scrollHeight - element.clientHeight > SCROLL_EDGE_EPSILON ||
    element.scrollWidth - element.clientWidth > SCROLL_EDGE_EPSILON
}

export function syncCanvasWheelScroll(element: HTMLElement): void {
  element.classList.toggle('nowheel', canScrollElement(element))
}
