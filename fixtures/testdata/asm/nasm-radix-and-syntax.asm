%define N 10
section .data
msg db `hi\n`, 0
len equ $ - msg
mov ax, 1100_1000b
mov ax, 1100_1000y
mov ax, 0b1100_1000
mov ax, 0y1100_1000
mov ax, 0q777
mov ax, 777q
mov ax, 0hff
mov ax, 0abh
mov ax, 0d200
mov ax, 200d
mov ax, $0ff
mov qword [rel msg + rcx*8], r8d
rep movsb
dd 1.222_222_222
