<?php
/**
 * @param string $name
 * @param ?Foo|null $opt
 * @param array<string, int> $map
 * @param array{id: int, name?: string} $shape
 * @param \App\Models\User[] &$users
 * @param (Foo&Bar)|null ...$rest
 * @param callable(int): bool $cb
 * @return string Description here
 * @throws \InvalidArgumentException When invalid
 */
function handle($name, $opt, $map, $shape, &$users, ...$rest) {
    /* @param string $ignored */
    return $name;
}
