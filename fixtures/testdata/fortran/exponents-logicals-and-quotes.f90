! Double-precision exponents, logical operators, and doubled quotes
program demo
  implicit none
  double precision :: x = 1.25d-3, y = 2.5D+4
  logical :: ok = .true. .and. .not. .false.
  character(len=20) :: msg = 'don''t stop'
  if (ok .and. x .lt. y) then
    print *, "value = ""ok""", x
  end if
end program demo
