; escribir ARCHIVO TEXTO: crea (o reemplaza) un archivo con una linea de texto.
.include "os/lib/sys.inc"

    MOV r8, r1                ; r8 = nombre
    CALL u_split
    MOV r10, r0               ; r10 = texto
    LB r2, [r8]
    CMPI r2, 0
    JEQ usage
    MOV r1, r8
    LI r2, 1
    LI r0, SYS_OPEN
    SYSCALL
    CMPI r0, 0
    JLT failed
    MOV r9, r0                ; r9 = descriptor

    ; El texto termina en 0 dentro de los argumentos: ese 0 se cambia por
    ; un salto de linea y se escribe todo junto.
    MOV r1, r10
    CALL u_strlen
    ADD r2, r10, r0
    LI r3, 10
    SB r3, [r2]
    ADDI r11, r0, 1           ; r11 = bytes a escribir
    MOV r1, r9
    MOV r2, r10
    MOV r3, r11
    LI r0, SYS_WRITE
    SYSCALL
    MOV r12, r0
    MOV r1, r9
    LI r0, SYS_CLOSE
    SYSCALL
    CMP r12, r11
    JEQ exit
    LI r1, s_full
    CALL u_puts
    JMP exit
usage:
    LI r1, s_usage
    CALL u_puts
    JMP exit
failed:
    LI r1, s_failed
    CALL u_puts
exit:
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

s_usage:  .asciz "uso: escribir ARCHIVO TEXTO\n"
s_failed: .asciz "no se pudo crear el archivo\n"
s_full:   .asciz "el disco esta lleno\n"
