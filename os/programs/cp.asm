; cp ORIGEN DESTINO: copia un archivo.
.include "os/lib/sys.inc"

.equ CHUNK, 256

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
    LI r2, 0
    LI r0, SYS_OPEN
    SYSCALL
    CMPI r0, 0
    JLT missing
    MOV r9, r0                ; r9 = descriptor de origen
    MOV r1, r10
    LI r2, 1
    LI r0, SYS_OPEN
    SYSCALL
    CMPI r0, 0
    JLT failed
    MOV r11, r0               ; r11 = descriptor de destino
loop:
    MOV r1, r9
    LI r2, buf
    LI r3, CHUNK
    LI r0, SYS_READ
    SYSCALL
    CMPI r0, 0
    JLE exit                  ; al terminar, el kernel cierra los archivos
    MOV r12, r0
    MOV r1, r11
    LI r2, buf
    MOV r3, r12
    LI r0, SYS_WRITE
    SYSCALL
    CMP r0, r12
    JEQ loop
    LI r1, s_full
    CALL u_puts
    JMP exit
usage:
    LI r1, s_usage
    CALL u_puts
    JMP exit
missing:
    LI r1, s_missing
    CALL u_puts
    JMP exit
failed:
    LI r1, s_failed
    CALL u_puts
exit:
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

s_usage:   .asciz "uso: cp ORIGEN DESTINO\n"
s_missing: .asciz "no existe el archivo de origen\n"
s_failed:  .asciz "no se pudo crear el destino\n"
s_full:    .asciz "el disco esta lleno\n"
buf:       .space CHUNK
