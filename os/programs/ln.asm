; ln ARCHIVO NOMBRE: le da otro nombre al mismo archivo. No es una copia: lo
; que se escribe por un nombre se lee por el otro, y el contenido se va
; recien cuando se borra el ultimo nombre.
; ln -s DESTINO NOMBRE: crea un enlace por ruta. NOMBRE lleva a DESTINO, que
; puede ser un archivo, una carpeta o algo que todavia no existe.
.include "os/lib/sys.inc"

    MOV r8, r1                ; r8 = el archivo
    CALL u_split
    MOV r10, r0               ; r10 = el nombre nuevo
    MOV r1, r8
    LI r2, s_flag
    CALL u_strcmp
    CMPI r0, 0
    JNE hard
    MOV r8, r10               ; con -s: r8 = el destino, r10 = el nombre
    MOV r1, r8
    CALL u_split
    MOV r10, r0
    LB r2, [r8]
    CMPI r2, 0
    JEQ usage
    LB r2, [r10]
    CMPI r2, 0
    JEQ usage
    MOV r1, r8
    MOV r2, r10
    LI r0, SYS_SYMLINK
    SYSCALL
    CMPI r0, 0
    JEQ exit
    LI r1, s_sfail
    CALL u_fail
    JMP exit
hard:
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
    CALL u_fail
    JMP exit
usage:
    LI r1, s_usage
    CALL u_fail
exit:
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

s_usage: .asciz "uso: ln ARCHIVO NOMBRE, o ln -s DESTINO NOMBRE\n"
s_flag:  .asciz "-s"
s_sfail: .asciz "no se pudo (ya hay algo con ese nombre, el destino pasa de 63 letras o no hay lugar)\n"
s_fail:  .asciz "no se pudo (el archivo no existe o es una carpeta, o ya hay algo con ese nombre)\n"
