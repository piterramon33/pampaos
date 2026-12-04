; contar: cuenta hasta 5 con una pausa entre numeros.
; Con dos copias en segundo plano se ve como el planificador las alterna.
.include "os/lib/sys.inc"

    LI r0, SYS_GETPID
    SYSCALL
    MOV r8, r0                ; r8 = pid
    LI r9, 1                  ; r9 = contador
next:
    LI r1, s_pid
    CALL u_puts
    MOV r1, r8
    CALL u_putdec
    LI r1, s_count
    CALL u_puts
    MOV r1, r9
    CALL u_putdec
    LI r1, 10
    CALL u_putc
    LI r2, 400000             ; pausa: quema ciclos de CPU a proposito
delay:
    ADDI r2, r2, -1
    CMPI r2, 0
    JNE delay
    ADDI r9, r9, 1
    CMPI r9, 6
    JNE next
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

s_pid:   .asciz "[pid "
s_count: .asciz "] cuenta "
