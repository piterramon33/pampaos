; mv ORIGEN DESTINO: cambia el nombre de un archivo o de una carpeta, o
; muda un archivo a otra carpeta. Si DESTINO es una carpeta, el archivo
; entra en ella con el nombre que tenia.
.include "os/lib/sys.inc"

.equ PATH_MAX, 64

    MOV r8, r1                ; r8 = origen
    CALL u_split
    MOV r10, r0               ; r10 = destino
    LB r2, [r8]
    CMPI r2, 0
    JEQ usage
    LB r2, [r10]
    CMPI r2, 0
    JEQ usage

    MOV r1, r8
    MOV r2, r10
    LI r0, SYS_RENAME
    SYSCALL
    CMPI r0, 0
    JEQ exit

    ; No se pudo: prueba con DESTINO/NOMBRE, por si DESTINO es una carpeta.
    MOV r9, r8                ; r9 = el nombre solo, despues de la ultima barra
    MOV r1, r8
base:
    LB r2, [r1]
    ADDI r1, r1, 1
    CMPI r2, 0
    JEQ build
    CMPI r2, '/'
    JNE base
    MOV r9, r1
    JMP base
build:
    LI r4, path               ; r4 = donde escribe, r5 = cuanto lugar queda
    LI r5, PATH_MAX-1
    MOV r1, r10
copy_dir:
    LB r2, [r1]
    CMPI r2, 0
    JEQ slash
    CMPI r5, 0
    JEQ failed
    SB r2, [r4]
    ADDI r1, r1, 1
    ADDI r4, r4, 1
    ADDI r5, r5, -1
    JMP copy_dir
slash:
    CMPI r5, 0
    JEQ failed
    LI r2, '/'
    SB r2, [r4]
    ADDI r4, r4, 1
    ADDI r5, r5, -1
copy_name:
    LB r2, [r9]
    SB r2, [r4]
    CMPI r2, 0
    JEQ again
    CMPI r5, 0
    JEQ failed
    ADDI r9, r9, 1
    ADDI r4, r4, 1
    ADDI r5, r5, -1
    JMP copy_name
again:
    MOV r1, r8
    LI r2, path
    LI r0, SYS_RENAME
    SYSCALL
    CMPI r0, 0
    JEQ exit
failed:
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

s_usage:  .asciz "uso: mv ORIGEN DESTINO\n"
s_failed: .asciz "no se pudo mover (no existe, esta en uso, o una carpeta solo cambia de nombre)\n"
    .align 4
path:     .space PATH_MAX
