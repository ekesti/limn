<?hh
// Hack strict mode example
/* Block comment */
type UserId = int;

final class Greeter {
  public function __construct(private string $prefix) {}

  <<__Memoize>>
  public async function greetAsync(string $name): Awaitable<string> {
    $msg = "{$this->prefix}, $name!\n";
    return $msg;
  }
}

<<__EntryPoint>>
async function main_async(): Awaitable<void> {
  $names = vec['Alice', 'Bob'];
  $g = new Greeter('Hello');
  foreach ($names as $n) {
    echo await $g->greetAsync($n);
  }
}
