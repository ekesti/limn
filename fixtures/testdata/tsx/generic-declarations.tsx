interface Column<T> {
  readonly key: keyof T;
}
class QueryCache<T> extends Base<T> {
  #entries = new Map<string, T>();
}
type Pair<A, B> = [A, B];
const x = y as Array<string>;
const el = <section><Header /><DataTable<Row> rows={rows} /></section>;
