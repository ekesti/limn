#!/usr/bin/scala
import scala.quoted.*

def quoteDemo(using Quotes): Expr[Int] = '{
  val ch = 'a'
  val esc = '\n'
  val x = 1
  ${ helper('x) }
}
