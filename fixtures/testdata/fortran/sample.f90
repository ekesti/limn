! Fortran sample
PROGRAM demo
  IMPLICIT NONE
  LOGICAL :: ok = .TRUE.
  CHARACTER(LEN=8) :: s = 'it''s ok'
  IF (ok .AND. 1 < 2) PRINT *, s
END PROGRAM demo
