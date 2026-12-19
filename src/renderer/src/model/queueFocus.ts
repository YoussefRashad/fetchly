/** Keep the same row if possible, otherwise advance in the order the user saw. */
export function focusOrder(visible: string[], current: string): string[] {
  const index = visible.indexOf(current);
  return index < 0 ? [] : [...visible.slice(index), ...visible.slice(0, index).reverse()];
}
