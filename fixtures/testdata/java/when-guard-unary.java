switch (o) {
  case Integer i when !ok -> yield -1;
  case Integer i when -i < 0 -> yield +2;
  case Integer i when ~mask != 0 -> yield !flag;
  case Integer i when ok -> 3;
  default -> 0;
}
int y = when - 1;
if (when != 0) when--;
