; hola: el programa mas chico posible.
.include "os/lib/sys.inc"

    LI r1, msg
    CALL u_puts
    LI r0, SYS_EXIT
    SYSCALL

.include "os/lib/ulib.inc"

msg: .asciz "Hola desde un proceso de usuario de PampaOS.\n"
