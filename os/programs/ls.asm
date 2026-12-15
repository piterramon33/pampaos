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
    CMPI r10, 4               ; un enlace por ruta: adonde lleva, y nada mas
    JNE sized
    LI r1, s_to
    CALL u_puts
    LI r1, entry
    LI r2, target
    LI r0, SYS_READLINK
    SYSCALL
    CMPI r0, 0
    JLT eol
    LI r1, target
    CALL u_puts
    JMP eol
sized:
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
    LI r1, entry              ; de quien es, si no es del sistema, y si es privado
    LI r0, SYS_OWNER          ; o compartido
    SYSCALL
    CMPI r0, 0
    JLE dated
    MOV r9, r0
    LI r3, 7
    AND r11, r9, r3
    CMPI r11, 0
    JEQ mode
    LI r1, s_of
    CALL u_puts
    CALL owner_name
mode:
    LI r3, 64                 ; del grupo del dueno (que para los demas es privado)
    AND r3, r9, r3
    CMPI r3, 0
    JEQ mode_priv
    LI r1, s_group
    CALL u_puts
    JMP mode_shared
mode_priv:
    LI r3, 8
    AND r3, r9, r3
    CMPI r3, 0
    JEQ mode_shared
    LI r1, s_priv
    CALL u_puts
mode_shared:
    LI r3, 16
    AND r3, r9, r3
    CMPI r3, 0
    JEQ mode_lent
    LI r1, s_shared
    CALL u_puts
mode_lent:
    LI r3, 32
    AND r3, r9, r3
    CMPI r3, 0
    JEQ dated
    LI r1, s_lent
    CALL u_puts
dated:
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

; owner_name: muestra el nombre del usuario r11. Los nombres estan en el
; archivo /usuarios ("1 ana", un renglon por usuario), que se lee una vez y
; solo vale si es del sistema; sin nombre, muestra "usuario N".
owner_name:
    LI r4, users_seen
    LW r5, [r4]
    CMPI r5, 0
    JNE on_scan
    LI r5, 1
    SW r5, [r4]
    LI r1, s_users
    LI r0, SYS_OWNER
    SYSCALL
    CMPI r0, 0
    JLT on_scan
    LI r3, 7
    AND r3, r0, r3
    CMPI r3, 0
    JNE on_scan
    LI r1, s_users
    LI r2, 0
    LI r0, SYS_OPEN
    SYSCALL
    CMPI r0, 0
    JLT on_scan
    MOV r12, r0
    MOV r1, r12
    LI r2, users
    LI r3, 255
    LI r0, SYS_READ
    SYSCALL
    MOV r13, r0
    MOV r1, r12
    LI r0, SYS_CLOSE
    SYSCALL
    LI r4, users
    LI r5, 0
    CMPI r13, 0
    JLE on_cut
    ADD r4, r4, r13
on_cut:
    SB r5, [r4]
on_scan:
    LI r4, users
on_line:
    LB r5, [r4]
    CMPI r5, 0
    JEQ on_none
    ADDI r6, r11, 48
    CMP r5, r6
    JNE on_skip
    LB r5, [r4+1]
    CMPI r5, ' '
    JNE on_skip
    ADDI r4, r4, 2
on_put:
    LB r1, [r4]
    CMPI r1, 0
    JEQ on_done
    CMPI r1, 10
    JEQ on_done
    PUSH r4
    CALL u_putc
    POP r4
    ADDI r4, r4, 1
    JMP on_put
on_skip:
    LB r5, [r4]
    CMPI r5, 0
    JEQ on_none
    ADDI r4, r4, 1
    CMPI r5, 10
    JNE on_skip
    JMP on_line
on_none:
    LI r1, s_user
    CALL u_puts
    MOV r1, r11
    CALL u_putdec
on_done:
    RET

.include "os/lib/ulib.inc"

s_bytes:   .asciz " bytes"
s_lock:    .asciz ", solo lectura"
s_dir:     .asciz "carpeta"
s_sep:     .asciz ", "
s_names:   .asciz " nombres"
s_missing: .asciz "no existe esa carpeta\n"
s_of:      .asciz ", de "
s_to:      .asciz "enlace a "
s_priv:    .asciz ", privado"
s_shared:  .asciz ", compartido"
s_lent:    .asciz ", prestado"
s_group:   .asciz ", del grupo"
s_user:    .asciz "usuario "
s_users:   .asciz "/usuarios"
    .align 4
entry:   .space 24
stamp:   .space 20
users_seen: .word 0
target:  .space 64
users:   .space 256
