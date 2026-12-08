; mkdir CARPETA: crea una carpeta.
.include "os/lib/sys.inc"

    LB r2, [r1]
    CMPI r2, 0
    JEQ usage
    LI r0, SYS_MKDIR
    SYSCALL
    CMPI r0, 0
    JEQ exit
    LI r1, s_failed
    CALL u_puts
    JMP exit
usage:
    LI r1, s_usage
    CALL u_puts
exit:
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

s_usage:  .asciz "uso: mkdir CARPETA\n"
s_failed: .asciz "no se pudo crear (ya existe, el nombre no sirve, hay 3 niveles o el directorio esta lleno)\n"
