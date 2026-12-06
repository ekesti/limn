;; WebAssembly Text Format sample
(; Outer block comment
   (; nested block comment ;)
   still inside outer ;)
(module
  (type $binop (func (param i32 i32) (result i32)))
  (import "env" "log" (func $log (param i32)))
  (memory $mem 1 4)
  (table $tbl 2 funcref)
  (global $counter (mut i32) (i32.const 0))

  (data (i32.const 0) "hello\00\0a\u{1F600}\t\"world\"")
  (elem (i32.const 0) func $add)

  (func $add (export "add") (type $binop)
    (param $a i32) (param $b i32) (result i32)
    (local $sum i32)
    (local.set $sum
      (i32.add (local.get $a) (local.get $b)))
    (global.set $counter
      (i32.add (global.get $counter) (i32.const 1)))
    (local.get $sum))

  (func $compute (param $ptr i32) (result f64)
    (local $n i64)
    (local $v v128)
    (local.set $n (i64.load offset=16 align=8 (local.get $ptr)))
    (local.set $v (v128.load offset=32 align=16 (local.get $ptr)))
    (drop (memory.grow (i32.const 1)))
    (block $done
      (loop $again
        (br_if $done (i32.eqz (memory.size)))
        (call $log (call $add (i32.const 0x10_ff) (i32.const -42)))
        (br $done)))
    (if (result f64) (i32.const 1)
      (then (f64.add (f64.convert_i32_s (i32.wrap_i64 (local.get $n))) (f64.const 0x1.8p+2)))
      (else (select (f64.const -inf) (f64.const nan:0x200000) (i32.const 0)))))

  (start $init)
  (func $init
    (call
      $"my func" (i32.const 7))
    (drop))
  (func $"my func" (param $"a b" i32) (result i32)
    (local.get $"a b"))
)
