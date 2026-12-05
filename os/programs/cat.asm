; cat ARCHIVO: muestra el contenido de un archivo.
.include "os/lib/sys.inc"

.equ CHUNK, 256

    MOV r8, r1                ; r8 = nombre del archivo
    LB r2, [r8]
    CMPI r2, 0
    JEQ usage
    MOV r1, r8
    LI r2, 0
    LI r0, SYS_OPEN
    SYSCALL
    CMPI r0, 0
    JLT missing
    MOV r9, r0                ; r9 = descriptor
loop:
    MOV r1, r9
    LI r2, buf
    LI r3, CHUNK
    LI r0, SYS_READ
    SYSCALL
    CMPI r0, 0
    JLE close
    LI r2, buf                ; termina el tramo en 0 para mostrarlo
    ADD r2, r2, r0
    LI r3, 0
    SB r3, [r2]
    LI r1, buf
    CALL u_puts
    JMP loop
close:
    MOV r1, r9
    LI r0, SYS_CLOSE
    SYSCALL
    JMP exit
usage:
    LI r1, s_usage
    CALL u_puts
    JMP exit
missing:
    LI r1, s_missing
    CALL u_puts
exit:
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

s_usage:   .asciz "uso: cat ARCHIVO\n"
s_missing: .asciz "no existe ese archivo\n"
buf:       .space CHUNK+4
