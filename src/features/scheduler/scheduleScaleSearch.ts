export function findFloorIndex<T>(items: readonly T[], value: number, getStart: (item: T) => number) {
  let low = 0;
  let high = items.length - 1;
  let result = -1;

  while (low <= high) {
    const middle = low + Math.floor((high - low) / 2);
    if (getStart(items[middle]) <= value) {
      result = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return result;
}
