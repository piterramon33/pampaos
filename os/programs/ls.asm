; ls [CARPETA]: muestra los archivos y las carpetas de la carpeta actual,
; o de la que se nombra.
.include "os/lib/sys.inc"

    LB r2, [r1]
    CMPI r2, 0
    JEQ list
    LI r0, SYS_CHDIR          ; la carpeta actual es de cada proceso: el shell no se mueve
    SYSCALL
    CMPI r0, 0
    JEQ list
    LI r1, s_missing
    CALL u_puts
    JMP done
list:
    LI r8, 0                  ; r8 = indice en el directorio
next:
    MOV r1, r8
    LI r2, entry
    LI r0, SYS_READDIR
    SYSCALL
    CMPI r0, 0
    JLT done                  ; no hay mas entradas
    JEQ skip                  ; entrada vacia
    CMPI r0, 3
    JEQ skip                  ; es de otra carpeta
    MOV r10, r0               ; r10 = 1 un archivo, 2 una carpeta
    LI r1, entry
    CALL u_puts
    LI r1, entry
    CALL u_strlen
    MOV r9, r0
    CMPI r10, 2
    JNE pad
    LI r1, '/'
    CALL u_putc
    ADDI r9, r9, 1
pad:
    CMPI r9, 20               ; alinea la columna del tamano
    JGE size
    LI r1, ' '
    CALL u_putc
    ADDI r9, r9, 1
    JMP pad
size:
    CMPI r10, 2
    JNE bytes
    LI r1, s_dir
    CALL u_puts
    JMP when
bytes:
    LI r2, entry
    LW r1, [r2+20]
    CALL u_putdec
    LI r1, s_bytes
    CALL u_puts
    LI r1, entry              ; ls ya esta parado en la carpeta: alcanza el nombre
    LI r2, -1
    LI r0, SYS_PROTECT
    SYSCALL
    CMPI r0, 1
    JNE plain
    LI r1, s_lock
    CALL u_puts
plain:
    LI r1, entry              ; y cuantos nombres tiene, si son mas de uno
    LI r0, SYS_NLINK
    SYSCALL
    CMPI r0, 2
    JLT when
    MOV r9, r0
    LI r1, s_sep
    CALL u_puts
    MOV r1, r9
    CALL u_putdec
    LI r1, s_names
    CALL u_puts
when:
    LI r1, entry              ; la fecha, si el disco la guarda y la tiene
    LI r0, SYS_FDATE
    SYSCALL
    CMPI r0, 0
    JLE eol
    MOV r1, r0
    LI r2, stamp
    LI r0, SYS_DATESTR
    SYSCALL
    CMPI r0, 0
    JNE eol
    LI r1, s_sep
    CALL u_puts
    LI r1, stamp
    CALL u_puts
eol:
    LI r1, 10
    CALL u_putc
skip:
    ADDI r8, r8, 1
    JMP next
done:
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

s_bytes:   .asciz " bytes"
s_lock:    .asciz ", solo lectura"
s_dir:     .asciz "carpeta"
s_sep:     .asciz ", "
s_names:   .asciz " nombres"
s_missing: .asciz "no existe esa carpeta\n"
    .align 4
entry:   .space 24
stamp:   .space 20
