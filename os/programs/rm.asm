; rm ARCHIVO: borra un archivo, o una carpeta vacia.
; rm -r CARPETA: borra una carpeta con todo lo que tiene adentro.
.include "os/lib/sys.inc"

    LB r2, [r1]
    CMPI r2, 0
    JEQ usage
    LI r3, SYS_UNLINK
    LI r4, s_failed
    CMPI r2, '-'
    JNE go
    LB r2, [r1+1]
    CMPI r2, 'r'
    JNE usage
    LB r2, [r1+2]
    CMPI r2, ' '
    JNE usage
    ADDI r1, r1, 3
    LB r2, [r1]
    CMPI r2, 0
    JEQ usage
    LI r3, SYS_RMTREE
    LI r4, s_busy
go:
    MOV r0, r3
    PUSH r4
    SYSCALL
    POP r1
    CMPI r0, 0
    JEQ exit
    CALL u_puts
    JMP exit
usage:
    LI r1, s_usage
    CALL u_puts
exit:
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

s_usage:  .asciz "uso: rm ARCHIVO, o rm -r CARPETA para borrarla con lo que tiene adentro\n"
s_failed: .asciz "no se pudo borrar (no existe, esta en uso, es de solo lectura o es una carpeta con algo adentro: para esa, rm -r)\n"
s_busy:   .asciz "no se pudo borrar (no existe, o adentro hay algo en uso o de solo lectura): no se borro nada\n"
