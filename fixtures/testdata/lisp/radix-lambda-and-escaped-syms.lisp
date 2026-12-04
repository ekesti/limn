#| Nested block comment #| inner |# end |#
(defpackage :demo (:use :cl))
(in-package :demo)

(defun |sum-values| (xs &optional (acc #x0) &rest more &key (scale #b10))
  (let ((mask #o77)
        (ch #\Newline))
    (if (null xs) acc (* scale (+ acc mask)))))
