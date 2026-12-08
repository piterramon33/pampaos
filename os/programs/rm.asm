; rm ARCHIVO: borra un archivo, o una carpeta vacia.
.include "os/lib/sys.inc"

    LB r2, [r1]
    CMPI r2, 0
    JEQ usage
    LI r0, SYS_UNLINK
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

s_usage:  .asciz "uso: rm ARCHIVO\n"
s_failed: .asciz "no se pudo borrar (no existe, esta en uso o es una carpeta con algo adentro)\n"
