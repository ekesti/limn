///|
/// Expression evaluator with pattern matching.

pub(all) enum Expr {
  Num(Int)
  Mul(Expr, Expr)
}

pub struct Point {
  x : Double
  y : Double
} derive(Show)

pub trait Shape {
  area(Self) -> Double
}

impl Shape for Point with area(self) {
  self.x * self.y
}

extend Point with Show::{to_repr}

#derive(Eq, Debug)
pub enum Token {
  Ident(String)
  Number(Int64)
}

const MAX_ITEMS : Int = 64

pub fn eval(expr : Expr) -> Int {
  match expr {
    Num(n) => n
    Mul(a, b) => eval(a) * eval(b)
  }
}

fn Point::length(self : Point) -> Double {
  (self.x * self.x + self.y * self.y).sqrt()
}

fn[T] Array::push_pair(self : Array[T], a : T, b : T) -> Unit {
  self.push(a)
  self.push(b)
}

impl[T : Show] Show for Array[T] with output(self : Array[T], logger : Logger) {
  ignore(self)
  ignore(logger)
}

pub fn main {
  let mut total = 0
  let names = ["moon", "bit"]
  let p = Point::{ x: 3.0, y: 4.0 }
  for name in names {
    println("hello \{name}")
  }
  while total < MAX_ITEMS {
    total += 1
  }
  guard total > 0 else { return }
  let result = try eval(Num(42)) catch { _ => 0 } noraise { n => n }
  println("result = \{result}, length = \{p.length()}")
}
