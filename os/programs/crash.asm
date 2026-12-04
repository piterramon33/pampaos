; crash: intenta escribir fuera de su memoria.
; El kernel lo tiene que terminar sin que el resto del sistema se entere.
.include "os/lib/sys.inc"

    LI r1, msg
    CALL u_puts
    LI r1, 0x100000           ; muy por encima de sus 16 KB
    LI r2, 42
    SW r2, [r1]
    LI r1, bad
    CALL u_puts
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

msg: .asciz "Voy a escribir fuera de mi memoria...\n"
bad: .asciz "ERROR: la proteccion de memoria no funciono.\n"
