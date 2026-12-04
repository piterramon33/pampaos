; primos: muestra los numeros primos menores que 100.
.include "os/lib/sys.inc"

    LI r8, 2                  ; r8 = candidato
candidate:
    LI r9, 2                  ; r9 = divisor
try:
    MUL r2, r9, r9
    CMP r2, r8
    JGT is_prime              ; divisor*divisor > candidato: es primo
    MOD r2, r8, r9
    CMPI r2, 0
    JEQ advance
    ADDI r9, r9, 1
    JMP try
is_prime:
    MOV r1, r8
    CALL u_putdec
    LI r1, ' '
    CALL u_putc
advance:
    ADDI r8, r8, 1
    CMPI r8, 100
    JLT candidate
    LI r1, 10
    CALL u_putc
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"
