; ls: muestra los archivos del disco con su tamano.
.include "os/lib/sys.inc"

    LI r8, 0                  ; r8 = indice en el directorio
next:
    MOV r1, r8
    LI r2, entry
    LI r0, SYS_READDIR
    SYSCALL
    CMPI r0, 0
    JLT done                  ; no hay mas entradas
    JEQ skip                  ; entrada vacia
    LI r1, entry
    CALL u_puts
    LI r1, entry
    CALL u_strlen
    MOV r9, r0
pad:
    CMPI r9, 20               ; alinea la columna del tamano
    JGE size
    LI r1, ' '
    CALL u_putc
    ADDI r9, r9, 1
    JMP pad
size:
    LI r2, entry
    LW r1, [r2+20]
    CALL u_putdec
    LI r1, s_bytes
    CALL u_puts
skip:
    ADDI r8, r8, 1
    JMP next
done:
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

s_bytes: .asciz " bytes\n"
    .align 4
entry:   .space 24
