; df: muestra el espacio libre del disco.
.include "os/lib/sys.inc"

    LI r0, SYS_DISKFREE
    SYSCALL
    LI r2, 512
    MUL r1, r0, r2
    CALL u_putdec
    LI r1, s_free
    CALL u_puts
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

s_free: .asciz " bytes libres en el disco\n"
