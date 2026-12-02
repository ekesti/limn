#lang racket
#| nested #| comment |# |#
(define (square x)
  (let ([ok #t])
    (if ok (* x x) #f)))
