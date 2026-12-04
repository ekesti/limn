#!/usr/bin/env racket
#lang racket
#! R6RS shebang-style comment

#| Nested #| block |# comment |#
(define (check #:flag [ok #TRUE])
  #;(discarded datum)
  (let ([hex #xFF]
        [bin #b1010]
        [oct #o77])
    (if (and ok (not #FALSE)) (+ hex bin oct) 0)))
