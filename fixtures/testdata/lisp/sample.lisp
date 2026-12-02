#| Lisp #| nested |# comment |#
(defun add (x y)
  ; sum two numbers
  (let ((tag :sum))
    (list tag (+ x y) nil t)))
