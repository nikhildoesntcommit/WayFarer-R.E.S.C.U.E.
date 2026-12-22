/** A count of people in a region, to the three figures the model can stand behind: 8,49,245 is 8,49,000. */
export function roundPeople(v: number): string {
  const step = v >= 10_000 ? 10 ** (Math.floor(Math.log10(v)) - 2) : v >= 1000 ? 10 : 1;
  return (Math.round(v / step) * step).toLocaleString('en-IN');
}
