export function Dashboard<Row extends { id: string }>(props: { rows: Row[] }) {
  return useMemo<{ a: number }>(() => ({ a: 1 }), []);
}
