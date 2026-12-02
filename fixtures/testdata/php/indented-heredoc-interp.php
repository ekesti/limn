<?php
function f() {
  $s = <<<EOT
    hello $name and {$u->id}\n
    EOT;
  $r = <<<'NOW'
    raw $name
    NOW;
  return $s;
}
