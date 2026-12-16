; Rutinas compartidas por los programas de usuario.
; Se incluye al final de cada programa.

; u_puts: muestra el texto terminado en 0 que apunta r1.
u_puts:
    LI r0, SYS_PUTS
    SYSCALL
    RET

; u_fail: muestra el error que apunta r1 y deja en 1 el codigo de salida.
u_fail:
    PUSH r1
    LI r1, 1
    LI r0, SYS_CODE
    SYSCALL
    POP r1
    JMP u_puts

; u_putc: muestra el carácter en r1.
u_putc:
    LI r0, SYS_PUTC
    SYSCALL
    RET

; u_putdec: muestra r1 en decimal (r1 >= 0). Usa r0 a r5.
u_putdec:
    LI r2, 10
    LI r4, 0
u_pd_digit:
    MOD r3, r1, r2
    ADDI r3, r3, '0'
    PUSH r3
    ADDI r4, r4, 1
    DIV r1, r1, r2
    CMPI r1, 0
    JNE u_pd_digit
u_pd_out:
    POP r1
    LI r0, SYS_PUTC
    SYSCALL
    ADDI r4, r4, -1
    CMPI r4, 0
    JNE u_pd_out
    RET

; u_strcmp: compara los textos en r1 y r2. Devuelve 0 en r0 si son iguales.
u_strcmp:
    LB r3, [r1]
    LB r4, [r2]
    CMP r3, r4
    JNE u_sc_ne
    CMPI r3, 0
    JEQ u_sc_eq
    ADDI r1, r1, 1
    ADDI r2, r2, 1
    JMP u_strcmp
u_sc_eq:
    LI r0, 0
    RET
u_sc_ne:
    LI r0, 1
    RET

; u_strlen: devuelve en r0 el largo del texto en r1. Conserva r1.
u_strlen:
    LI r0, 0
u_sl_loop:
    ADD r2, r1, r0
    LB r2, [r2]
    CMPI r2, 0
    JEQ u_sl_done
    ADDI r0, r0, 1
    JMP u_sl_loop
u_sl_done:
    RET

; u_split: corta el texto en r1 en su primer espacio. Devuelve en r0 el
; comienzo de lo que sigue (un texto vacio si no habia nada mas).
u_split:
    LB r2, [r1]
    CMPI r2, 0
    JEQ u_sp_end
    CMPI r2, ' '
    JEQ u_sp_cut
    ADDI r1, r1, 1
    JMP u_split
u_sp_cut:
    LI r2, 0
    SB r2, [r1]
    ADDI r1, r1, 1
u_sp_skip:
    LB r2, [r1]
    CMPI r2, ' '
    JNE u_sp_end
    ADDI r1, r1, 1
    JMP u_sp_skip
u_sp_end:
    MOV r0, r1
    RET

; u_atoi: convierte el texto decimal en r1. Devuelve el número en r0,
; o -1 si no empieza con un dígito.
u_atoi:
    LI r0, 0
    LI r4, 10
    LB r2, [r1]
    CMPI r2, '0'
    JLT u_at_bad
    CMPI r2, '9'
    JGT u_at_bad
u_at_loop:
    LB r2, [r1]
    CMPI r2, '0'
    JLT u_at_done
    CMPI r2, '9'
    JGT u_at_done
    MUL r0, r0, r4
    ADDI r2, r2, -48
    ADD r0, r0, r2
    ADDI r1, r1, 1
    JMP u_at_loop
u_at_bad:
    LI r0, -1
u_at_done:
    RET
