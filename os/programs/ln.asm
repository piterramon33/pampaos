; ln ARCHIVO NOMBRE: le da otro nombre al mismo archivo. No es una copia: lo
; que se escribe por un nombre se lee por el otro, y el contenido se va
; recien cuando se borra el ultimo nombre.
.include "os/lib/sys.inc"

    MOV r8, r1                ; r8 = el archivo
    CALL u_split
    MOV r10, r0               ; r10 = el nombre nuevo
    LB r2, [r8]
    CMPI r2, 0
    JEQ usage
    LB r2, [r10]
    CMPI r2, 0
    JEQ usage
    MOV r1, r8
    MOV r2, r10
    LI r0, SYS_LINK
    SYSCALL
    CMPI r0, 0
    JEQ exit
    LI r1, s_fail
    CALL u_puts
    JMP exit
usage:
    LI r1, s_usage
    CALL u_puts
exit:
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

s_usage: .asciz "uso: ln ARCHIVO NOMBRE\n"
s_fail:  .asciz "no se pudo (el archivo no existe o es una carpeta, o ya hay algo con ese nombre)\n"
