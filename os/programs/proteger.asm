; proteger ARCHIVO: lo deja de solo lectura. No se puede escribir, cortar,
; borrar ni renombrar hasta sacarle la marca.
; proteger -n ARCHIVO: le saca la marca.
.include "os/lib/sys.inc"

    LB r2, [r1]
    CMPI r2, 0
    JEQ usage
    LI r3, 1
    CMPI r2, '-'
    JNE go
    LB r2, [r1+1]
    CMPI r2, 'n'
    JNE usage
    LB r2, [r1+2]
    CMPI r2, ' '
    JNE usage
    ADDI r1, r1, 3
    LB r2, [r1]
    CMPI r2, 0
    JEQ usage
    LI r3, 0
go:
    MOV r2, r3
    LI r0, SYS_PROTECT
    SYSCALL
    CMPI r0, 0
    JGE exit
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

s_usage:  .asciz "uso: proteger ARCHIVO, o proteger -n ARCHIVO para sacarle la marca\n"
s_failed: .asciz "no se pudo (no existe, es una carpeta o alguien lo esta escribiendo)\n"
