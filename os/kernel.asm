; ============================================================
; Kernel de PampaOS para el procesador P32
;
; - Arranca en la direccion 0, en modo kernel y con interrupciones apagadas.
; - Cada proceso vive en su propia region de memoria (registros base/limit):
;   ve su codigo a partir de la direccion 0 y no puede tocar nada mas.
; - Planificador round-robin con desalojo por temporizador.
; - Asignador de memoria first-fit con lista de bloques libres y fusion.
; - Sistema de archivos PFS sobre un disco de sectores; los programas se
;   cargan desde ahi.
; - El kernel no es reentrante: corre siempre con interrupciones apagadas.
;
; Convencion interna: r0 devuelve, r1-r3 son argumentos, r0-r7 se pueden
; pisar en cualquier llamada y r8-r12 se conservan.
; ============================================================

.include "os/lib/sys.inc"

.equ CONSOLE,     0xFFFF0000
.equ KBD_DATA,    0xFFFF0004
.equ KBD_PEEK,    0xFFFF0008
.equ TIMER,       0xFFFF0010
.equ DISK_SECTOR, 0xFFFF0020
.equ DISK_ADDR,   0xFFFF0024
.equ DISK_CMD,    0xFFFF0028
.equ DISK_STATUS, 0xFFFF002C
.equ DISK_SIZE,   0xFFFF0030
.equ VIDEO_MODE,  0xFFFF0040
.equ VIDEO_ADDR,  0xFFFF0044
.equ VIDEO_SYNC,  0xFFFF0048
.equ CLOCK,       0xFFFF0014
.equ DATE,        0xFFFF0018
.equ PAD,         0xFFFF005C
.equ MOUSE_X,     0xFFFF0050
.equ MOUSE_Y,     0xFFFF0054
.equ MOUSE_BTN,   0xFFFF0058
.equ NET_ADDR,    0xFFFF0060
.equ NET_TX_ADDR, 0xFFFF0064
.equ NET_TX_LEN,  0xFFFF0068
.equ NET_RX_LEN,  0xFFFF006C
.equ NET_RX_ADDR, 0xFFFF0070

; Red
.equ NPORT,     8             ; puertos abiertos a la vez
.equ NQ,        4             ; paquetes en espera por puerto
.equ NET_HDR,   6
.equ NET_DATA,  240           ; datos por paquete
.equ NET_FRAME, 246
.equ Q_LEN,     0
.equ Q_SRC,     4
.equ Q_DATA,    8
.equ Q_SIZE,    248
.equ N_PORT,    0             ; 0 = entrada libre
.equ N_OWNER,   4
.equ N_COUNT,   8
.equ N_HEAD,    12
.equ N_SRC,     16            ; de donde vino el ultimo paquete entregado
.equ N_Q,       20
.equ N_SIZE,    1012          ; 20 + NQ * Q_SIZE

; Pantalla: los ultimos 64 KB de la memoria quedan para la imagen.
.equ FB_ADDR,   0x3F0000
.equ SCREEN_W,  320
.equ SCREEN_H,  200
.equ COORD_MAX, 0x8000        ; coordenadas y tamanos mas grandes se descartan
.equ TEXT_MAX,  64            ; largo de un texto en pantalla, con el 0 final

; Superficie de dibujo: donde estan los pixeles y de que tamano es. Todas las
; rutinas de dibujo reciben una y recortan contra ella.
.equ S_BASE,    0
.equ S_W,       4
.equ S_H,       8
.equ S_STRIDE,  12            ; bytes entre una fila y la siguiente

; Ventanas. Cada una tiene su propia superficie, pedida al monticulo; el
; kernel arma la pantalla con todas. Los campos desde W_SURF forman una
; superficie como las de arriba.
.equ NWIN,       6
.equ WIN_MIN_W,  24
.equ WIN_MAX_W,  300
.equ WIN_MIN_H,  8
.equ WIN_MAX_H,  170
.equ TITLE_H,    11           ; filas del marco por encima del contenido
.equ NBTN,       8            ; botones por ventana
.equ NEVENT,     8            ; eventos en espera por ventana
.equ WM_PERIOD,  8            ; tics entre dos redibujos de la pantalla
.equ WM_OWNER,   1            ; valor de gfx_owner mientras hay ventanas
.equ COLOR_DESK, 23

.equ W_USED,    0
.equ W_OWNER,   4             ; PCB del proceso que la abrio
.equ W_X,       8             ; esquina del contenido en la pantalla
.equ W_Y,       12
.equ W_SURF,    16
.equ W_BASE,    16
.equ W_W,       20
.equ W_H,       24
.equ W_STRIDE,  28
.equ W_DIRTY,   32            ; el contenido cambio y falta mostrarlo
.equ W_NEV,     36
.equ W_NBTN,    40
.equ W_TITLE,   44            ; 20 bytes
.equ W_EVQ,     64            ; NEVENT eventos de 3 numeros: tipo, a, b
.equ W_BTNS,    160           ; NBTN botones de 5 numeros: x, y, ancho, alto, numero
.equ W_KEYS,    320           ; 1 si el programa pidio el teclado
.equ W_SIZE,    324

.equ EV_CLICK,  1             ; a, b = posicion dentro de la ventana
.equ EV_BUTTON, 2             ; a = numero del boton
.equ EV_KEY,    3             ; a = tecla
.equ KEY_ESC,   27            ; devuelve el teclado a la terminal

.equ RAM_TOP,   0x400000      ; 4 MB de memoria fisica
.equ QUANTUM,   20000         ; ciclos de CPU por turno
.equ NPROC,     8             ; maximo de procesos
.equ PROC_MEM,  0x8000        ; memoria de cada proceso (32 KB)
.equ PROG_MAX,  0x7000        ; tamano maximo de un programa (56 sectores)
.equ ENV_SIZE,  528           ; las variables que hereda un proceso: "NOMBRE=VALOR" con su 0, uno atras de otro
.equ ARG_MAX,   64            ; argumentos de un programa, con el 0 final

; Bloque de control de proceso (PCB)
.equ P_STATE,   0
.equ P_REGS,    4             ; r0..r15
.equ P_PC,      68
.equ P_STATUS,  72
.equ P_BASE,    76
.equ P_LIMIT,   80
.equ P_NAME,    84            ; nombre del programa, 20 bytes
.equ P_WAIT,    104           ; tic en que vence su espera de red, o 0
.equ P_SLEEP,   108           ; milisegundo en que se despierta, o 0
.equ P_IN,      112           ; tuberia de la que lee en lugar del teclado, o 0
.equ P_OUT,     116           ; tuberia a la que escribe en lugar de la consola, o 0
.equ P_EOF,     120           ; ya se le aviso que su entrada termino
.equ P_PUTS,    124           ; bytes ya entregados de un puts que quedo a medias
.equ P_CWD,     128           ; su carpeta actual: 0 la raiz, o numero de entrada + 1
.equ P_UID,     132           ; su usuario: 0 el sistema, que puede todo; lo heredan los que lanza
.equ P_CALLER,  136           ; el usuario del proceso que lo lanzo (para un programa prestado no es el suyo)
.equ P_PARENT,  140           ; el PCB del proceso que lo lanzo (0 los del arranque)
.equ P_CODE,    144           ; su codigo de salida: 0 si todo anduvo bien
.equ P_CODES,   148           ; un byte por lugar de la tabla: con que codigo termino el proceso que
                              ; este lanzo en ese lugar
.equ P_INT,     156           ; a una shell: se apreto Ctrl+C mientras corria algo suyo
.equ P_SIZE,    160

; Codigos de salida que pone el kernel
.equ X_FAULT,   128           ; termino por una falla
.equ X_KILLED,  129           ; lo termino otro proceso
.equ X_CTRLC,   130           ; lo corto Ctrl+C

; Tuberias: lo que un proceso escribe lo lee otro.
.equ NPIPE,     3
.equ PIPE_BUF,  256           ; bytes en espera (potencia de 2)
.equ PI_USED,   0
.equ PI_OWNER,  4             ; PCB del que la creo, hasta que la suelta
.equ PI_READERS, 8            ; procesos que leen de ella
.equ PI_WRITERS, 12           ; y que escriben
.equ PI_HEAD,   16
.equ PI_COUNT,  20
.equ PI_BUF,    24
.equ PI_SIZE,   280

.equ SPR_MAX,   32            ; lado maximo de un dibujo (sprite)
.equ SPR_SCALE, 4             ; escala maxima
.equ SLEEP_MAX, 60000         ; lo mas que duerme una llamada, en ms

.equ ST_FREE,    0
.equ ST_READY,   1
.equ ST_BLOCKED, 2

.equ CAUSE_SYSCALL, 1
.equ CAUSE_TIMER,   2
.equ CAUSE_KBD,     3
.equ CAUSE_ILLEGAL, 4
.equ CAUSE_MEMORY,  5
.equ CAUSE_NET,     7

; Sistema de archivos PFS (el formato esta descripto en src/pfs.js)
.equ SECTOR,       512
.equ FS_MAGIC,     0x31534650
.equ FS_VERSION,   3          ; la 2 (sin fechas) y la 1 (ademas, directorio de 4 sectores) tambien se montan
.equ FAT_START,    1
.equ FAT_SECTORS,  16
.equ DIR_MAX,      8          ; sectores de directorio desde la version 2
.equ SEC_ENTRIES,  16         ; entradas de directorio por sector
.equ MAX_SECTORS,  2048
.equ NAME_MAX,     20         ; con el 0 final

; Entrada de directorio
.equ D_SIZE,    20
.equ D_FIRST,   24
.equ D_USED,    28            ; un byte: 1 = en uso
.equ D_KIND,    29            ; un byte: 0 archivo, 1 carpeta, 2 otro nombre de un archivo (D_SIZE dice cual: su numero de entrada + 1)
.equ D_PARENT,  30            ; un byte: la carpeta donde esta (0 la raiz, o numero de entrada + 1)
.equ D_LOCK,    31            ; un byte de marcas: bit 0 = de solo lectura (solo archivos), bits 1 a 3 = el
                              ; usuario dueno, bit 4 = privado, bit 5 = compartido
.equ L_LOCK,    1
.equ L_OWNER,   14
.equ L_PRIV,    16            ; los demas no lo leen ni entran
.equ L_SHARED,  32            ; los demas tambien pueden cambiarlo
.equ L_GROUP,   128           ; solo para el grupo del dueno: sus companeros lo leen y lo cambian, los demas no
.equ L_LENT,    64            ; un programa prestado: corre con el usuario de su dueno, no con el de quien lo lanza
.equ NUSER,     8
.equ PATH_MAX,  64            ; una ruta, con el 0 final
.equ DEPTH_MAX, 3             ; carpetas una adentro de otra
.equ D_ENTRY,   32

; Tabla de archivos abiertos
.equ NFILES,    8
.equ F_USED,    0
.equ F_OWNER,   4             ; PCB del proceso que lo abrio
.equ F_ENTRY,   8             ; su entrada de directorio
.equ F_POS,     12
.equ F_MODE,    16            ; 0 lectura, 1 escritura en orden (desde cero o agregando), 2 cambiar (lee y escribe)
.equ F_SECTOR,  20            ; sector donde cae F_POS
.equ F_SIZE,    24

; ------------------------------------------------------------
; Arranque
; ------------------------------------------------------------
_start:
    LI sp, kstack_top
    LI r1, trap
    MTC ivt, r1

    ; El monticulo es un unico bloque libre desde el final del kernel
    ; hasta donde empieza la pantalla. Cabecera de bloque: [tamano, siguiente].
    LI r1, kernel_end
    LI r2, FB_ADDR
    SUB r2, r2, r1
    SW r2, [r1]
    LI r3, 0
    SW r3, [r1+4]
    LI r3, free_head
    SW r1, [r3]

    LI r1, str_banner
    CALL kputs
    CALL fs_mount

    LI r1, name_idle          ; queda como pid 0
    LI r2, str_empty
    CALL spawn_by_name
    CMPI r0, 0
    JLT boot_fail
    LI r1, name_sh            ; queda como pid 1
    LI r2, str_empty
    CALL spawn_by_name
    CMPI r0, 0
    JLT boot_fail

    LI r1, proc_table
    LI r2, cur_pcb
    SW r1, [r2]
    LI r1, TIMER
    LI r2, QUANTUM
    SW r2, [r1]
    JMP schedule

boot_fail:
    LI r1, str_noboot
    CALL kputs
    HALT

; ------------------------------------------------------------
; Entrada de trampas: llamadas al sistema, interrupciones y fallas
; ------------------------------------------------------------
trap:
    MTC s0, r1                ; guarda r1 para poder usarlo
    LI r1, cur_pcb
    LW r1, [r1]
    SW r0,  [r1+P_REGS+0]
    SW r2,  [r1+P_REGS+8]
    SW r3,  [r1+P_REGS+12]
    SW r4,  [r1+P_REGS+16]
    SW r5,  [r1+P_REGS+20]
    SW r6,  [r1+P_REGS+24]
    SW r7,  [r1+P_REGS+28]
    SW r8,  [r1+P_REGS+32]
    SW r9,  [r1+P_REGS+36]
    SW r10, [r1+P_REGS+40]
    SW r11, [r1+P_REGS+44]
    SW r12, [r1+P_REGS+48]
    SW r13, [r1+P_REGS+52]
    SW r14, [r1+P_REGS+56]
    SW r15, [r1+P_REGS+60]
    MFC r2, s0
    SW r2,  [r1+P_REGS+4]
    MFC r2, epc
    SW r2,  [r1+P_PC]
    MFC r2, estatus
    SW r2,  [r1+P_STATUS]

    LI sp, kstack_top
    MOV r8, r1                ; r8 = PCB del proceso interrumpido
    MFC r2, cause
    CMPI r2, CAUSE_SYSCALL
    JEQ sys_entry
    CMPI r2, CAUSE_TIMER
    JEQ timer_irq
    CMPI r2, CAUSE_KBD
    JEQ kbd_irq
    CMPI r2, CAUSE_NET
    JEQ net_irq
    JMP fault

; Vuelve al proceso apuntado por cur_pcb.
resume:
    LI r1, cur_pcb
    LW r1, [r1]
    LW r2, [r1+P_PC]
    MTC epc, r2
    LW r2, [r1+P_STATUS]
    MTC estatus, r2
    LW r2, [r1+P_BASE]
    MTC base, r2
    LW r2, [r1+P_LIMIT]
    MTC limit, r2
    LW r0,  [r1+P_REGS+0]
    LW r2,  [r1+P_REGS+8]
    LW r3,  [r1+P_REGS+12]
    LW r4,  [r1+P_REGS+16]
    LW r5,  [r1+P_REGS+20]
    LW r6,  [r1+P_REGS+24]
    LW r7,  [r1+P_REGS+28]
    LW r8,  [r1+P_REGS+32]
    LW r9,  [r1+P_REGS+36]
    LW r10, [r1+P_REGS+40]
    LW r11, [r1+P_REGS+44]
    LW r12, [r1+P_REGS+48]
    LW r13, [r1+P_REGS+52]
    LW r14, [r1+P_REGS+56]
    LW r15, [r1+P_REGS+60]
    LW r1,  [r1+P_REGS+4]
    IRET

; ------------------------------------------------------------
; Planificador round-robin
; Elige el siguiente proceso listo despues del actual. El pid 0 (idle)
; solo corre cuando no hay ningun otro listo.
; ------------------------------------------------------------
timer_irq:
    LI r1, ticks
    LW r2, [r1]
    ADDI r2, r2, 1
    SW r2, [r1]
    CALL wm_tick              ; raton y redibujo de las ventanas
    CALL net_timeouts         ; esperas de red vencidas

schedule:
    LI r1, cur_pcb
    LW r1, [r1]
    LI r2, proc_table
    LI r4, P_SIZE
    SUB r3, r1, r2
    DIV r3, r3, r4            ; r3 = indice del proceso actual
    LI r5, NPROC
sch_loop:
    ADDI r3, r3, 1
    CMPI r3, NPROC
    JLT sch_check
    LI r3, 0
sch_check:
    CMPI r3, 0
    JEQ sch_next
    MUL r6, r3, r4
    ADD r6, r6, r2
    LW r7, [r6+P_STATE]
    CMPI r7, ST_READY
    JEQ sch_pick
sch_next:
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE sch_loop
    MOV r6, r2                ; nadie listo: corre idle
sch_pick:
    LI r1, cur_pcb
    SW r6, [r1]
    JMP resume

; ------------------------------------------------------------
; Interrupcion de teclado
; Despierta a los procesos bloqueados. Ctrl+C (codigo 3) termina el
; proceso que la shell esta esperando en primer plano.
; ------------------------------------------------------------
kbd_irq:
    LI r1, pad_owner
    LW r9, [r1]
    CMPI r9, 0
    JEQ kbd_normal
kbd_pad:                      ; un juego tiene el mando: las teclas se descartan
    LI r1, KBD_DATA
    LW r2, [r1]
    CMPI r2, -1
    JEQ kbd_wake
    CMPI r2, 3
    JNE kbd_pad
    LI r2, X_CTRLC
    SW r2, [r9+P_CODE]
    LW r1, [r9+P_PARENT]      ; y la shell que lo lanzo (aunque sea por como) se
    LI r3, NPROC              ; entera: si corria un guion, el guion se corta
kbd_pad_up:
    CMPI r1, 0
    JEQ kbd_pad_kill
    LB r2, [r1+P_NAME]
    CMPI r2, 's'
    JNE kbd_pad_next
    LB r2, [r1+P_NAME+1]
    CMPI r2, 'h'
    JNE kbd_pad_next
    LB r2, [r1+P_NAME+2]
    CMPI r2, 0
    JNE kbd_pad_next
    LI r2, 1
    SW r2, [r1+P_INT]
    JMP kbd_pad_kill
kbd_pad_next:
    LW r1, [r1+P_PARENT]
    ADDI r3, r3, -1
    CMPI r3, 0
    JNE kbd_pad_up
kbd_pad_kill:
    MOV r1, r9                ; Ctrl+C termina al juego, este en primer plano o no
    CALL proc_free
    LI r1, str_ctrlc
    CALL kputs
    JMP kbd_wake
kbd_normal:
    LI r1, KBD_PEEK
    LW r2, [r1]
    CMPI r2, 3
    JEQ kbd_ctrlc
    CALL wm_keys              ; si una ventana tiene el teclado, son para ella
    JMP kbd_wake
kbd_ctrlc:
    LI r1, KBD_DATA
    LW r2, [r1]               ; consume el Ctrl+C
    LI r9, proc_table+P_SIZE  ; PCB de la shell (pid 1)
    MOV r12, r9               ; r12 = la ultima shell de la cadena: se entera de
    LW r2, [r9+P_STATE]       ; que se apreto Ctrl+C, y si corria un guion lo corta
    CMPI r2, ST_BLOCKED
    JNE kbd_found
    LW r2, [r9+P_REGS+0]
    CMPI r2, SYS_WAIT
    JNE kbd_found
    LI r10, NPROC             ; el que esta adelante es el ultimo de la cadena de
kbd_front:                    ; esperas: la shell espera a como, como a otra shell,
    LW r1, [r9+P_REGS+4]      ; esa shell a un programa...
    CALL pcb_of
    MOV r11, r0
    LW r2, [r11+P_STATE]
    CMPI r2, ST_FREE
    JEQ kbd_found
    MOV r9, r11
    CALL is_shell
    CMPI r0, 0
    JEQ kbd_step
    MOV r12, r9
kbd_step:
    LW r2, [r9+P_STATE]
    CMPI r2, ST_BLOCKED
    JNE kbd_found
    LW r2, [r9+P_REGS+0]
    CMPI r2, SYS_WAIT
    JNE kbd_found
    ADDI r10, r10, -1
    CMPI r10, 0
    JNE kbd_front
kbd_found:
    LI r2, 1
    SW r2, [r12+P_INT]
    LI r2, proc_table+P_SIZE
    CMP r9, r2
    JEQ kbd_wake
    CALL is_shell             ; una shell no se termina: Ctrl+C no saca a nadie
    CMPI r0, 0                ; de su sesion
    JNE kbd_wake
    LW r2, [r9+P_STATE]
    CMPI r2, ST_FREE
    JEQ kbd_pipes
    LI r2, X_CTRLC
    SW r2, [r9+P_CODE]
    MOV r1, r9
    CALL proc_free
kbd_pipes:
    CALL pipe_kill_all        ; si era una tuberia, se va entera
    LI r1, str_ctrlc
    CALL kputs
kbd_wake:
    CALL wake_all
    JMP schedule

; is_shell: r9 = PCB -> r0 = 1 si el proceso se llama "sh". Usa r2.
is_shell:
    LI r0, 0
    LB r2, [r9+P_NAME]
    CMPI r2, 's'
    JNE is_shell_ret
    LB r2, [r9+P_NAME+1]
    CMPI r2, 'h'
    JNE is_shell_ret
    LB r2, [r9+P_NAME+2]
    CMPI r2, 0
    JNE is_shell_ret
    LI r0, 1
is_shell_ret:
    RET

; ------------------------------------------------------------
; Fallas: el proceso culpable se termina y el sistema sigue
; ------------------------------------------------------------
fault:
    MOV r11, r2
    LI r1, str_fault1
    CALL kputs
    MOV r1, r8
    CALL pid_of
    MOV r1, r0
    CALL kputdec
    LI r1, str_fault2
    CALL kputs
    ADDI r1, r8, P_NAME
    CALL kputs
    LI r1, str_fault3
    CALL kputs
    LI r1, str_illegal
    CMPI r11, CAUSE_ILLEGAL
    JEQ fault_msg
    LI r1, str_memory
    CMPI r11, CAUSE_MEMORY
    JEQ fault_msg
    LI r1, str_divzero
fault_msg:
    CALL kputs
    LI r2, X_FAULT
    SW r2, [r8+P_CODE]
    MOV r1, r8
    CALL proc_free
    CALL wake_all
    JMP schedule

; ------------------------------------------------------------
; Llamadas al sistema (r8 = PCB del proceso que llama)
; ------------------------------------------------------------
sys_entry:
    LW r0, [r8+P_REGS+0]
    LW r1, [r8+P_REGS+4]
    LW r2, [r8+P_REGS+8]
    LW r3, [r8+P_REGS+12]
    LW r4, [r8+P_UID]         ; de quien es lo que se pide
    LI r5, cur_uid
    SW r4, [r5]
    LI r4, 0                  ; y todavia no siguio ningun enlace por ruta
    LI r5, pw_hops
    SW r4, [r5]
    LI r4, -1
    LI r5, pw_start
    SW r4, [r5]
    CMPI r0, SYS_EXIT
    JEQ sys_exit
    CMPI r0, SYS_PUTC
    JEQ sys_putc
    CMPI r0, SYS_GETC
    JEQ sys_getc
    CMPI r0, SYS_YIELD
    JEQ sys_yield
    CMPI r0, SYS_GETPID
    JEQ sys_getpid
    CMPI r0, SYS_SPAWN
    JEQ sys_spawn
    CMPI r0, SYS_PUTS
    JEQ sys_puts
    CMPI r0, SYS_WAIT
    JEQ sys_wait
    CMPI r0, SYS_KILL
    JEQ sys_kill
    CMPI r0, SYS_PS
    JEQ sys_ps
    CMPI r0, SYS_MEMFREE
    JEQ sys_memfree
    CMPI r0, SYS_TICKS
    JEQ sys_ticks
    CMPI r0, SYS_OPEN
    JEQ sys_open
    CMPI r0, SYS_READ
    JEQ sys_read
    CMPI r0, SYS_WRITE
    JEQ sys_write
    CMPI r0, SYS_CLOSE
    JEQ sys_close
    CMPI r0, SYS_UNLINK
    JEQ sys_unlink
    CMPI r0, SYS_READDIR
    JEQ sys_readdir
    CMPI r0, SYS_DISKFREE
    JEQ sys_diskfree
    CMPI r0, SYS_GFX
    JEQ sys_gfx
    CMPI r0, SYS_RECT
    JEQ sys_rect
    CMPI r0, SYS_TEXT
    JEQ sys_text
    CMPI r0, SYS_MOUSE
    JEQ sys_mouse
    CMPI r0, SYS_WOPEN
    JEQ sys_wopen
    CMPI r0, SYS_WCLOSE
    JEQ sys_wclose
    CMPI r0, SYS_WRECT
    JEQ sys_wrect
    CMPI r0, SYS_WTEXT
    JEQ sys_wtext
    CMPI r0, SYS_WBUTTON
    JEQ sys_wbutton
    CMPI r0, SYS_WEVENT
    JEQ sys_wevent
    CMPI r0, SYS_WKEYS
    JEQ sys_wkeys
    CMPI r0, SYS_RENAME
    JEQ sys_rename
    CMPI r0, SYS_NOPEN
    JEQ sys_nopen
    CMPI r0, SYS_NSEND
    JEQ sys_nsend
    CMPI r0, SYS_NRECV
    JEQ sys_nrecv
    CMPI r0, SYS_NSRC
    JEQ sys_nsrc
    CMPI r0, SYS_SPRITE
    JEQ sys_sprite
    CMPI r0, SYS_PAD
    JEQ sys_pad
    CMPI r0, SYS_MILLIS
    JEQ sys_millis
    CMPI r0, SYS_SLEEP
    JEQ sys_sleep
    CMPI r0, SYS_FLIP
    JEQ sys_flip
    CMPI r0, SYS_PIPE
    JEQ sys_pipe
    CMPI r0, SYS_SPAWNIO
    JEQ sys_spawnio
    CMPI r0, SYS_PCLOSE
    JEQ sys_pclose
    CMPI r0, SYS_PIPED
    JEQ sys_piped
    CMPI r0, SYS_MKDIR
    JEQ sys_mkdir
    CMPI r0, SYS_CHDIR
    JEQ sys_chdir
    CMPI r0, SYS_GETCWD
    JEQ sys_getcwd
    CMPI r0, SYS_SEEK
    JEQ sys_seek
    CMPI r0, SYS_TRUNC
    JEQ sys_trunc
    CMPI r0, SYS_RMTREE
    JEQ sys_rmtree
    CMPI r0, SYS_PROTECT
    JEQ sys_protect
    CMPI r0, SYS_NOW
    JEQ sys_now
    CMPI r0, SYS_FDATE
    JEQ sys_fdate
    CMPI r0, SYS_DATESTR
    JEQ sys_datestr
    CMPI r0, SYS_LINK
    JEQ sys_link
    CMPI r0, SYS_NLINK
    JEQ sys_nlink
    CMPI r0, SYS_SETENV
    JEQ sys_setenv
    CMPI r0, SYS_GETENV
    JEQ sys_getenv
    CMPI r0, SYS_CODE
    JEQ sys_code
    CMPI r0, SYS_CHILD
    JEQ sys_child
    CMPI r0, SYS_INTR
    JEQ sys_intr
    CMPI r0, SYS_GROUP
    JEQ sys_group
    CMPI r0, SYS_CALLER
    JEQ sys_caller
    CMPI r0, SYS_LEND
    JEQ sys_lend
    CMPI r0, SYS_SYMLINK
    JEQ sys_symlink
    CMPI r0, SYS_READLINK
    JEQ sys_readlink
    CMPI r0, SYS_GETUID
    JEQ sys_getuid
    CMPI r0, SYS_SETUID
    JEQ sys_setuid
    CMPI r0, SYS_CHOWN
    JEQ sys_chown
    CMPI r0, SYS_CHMOD
    JEQ sys_chmod
    CMPI r0, SYS_OWNER
    JEQ sys_owner
sys_err:
    LI r0, -1
    JMP sys_ret
sys_ok:
    LI r0, 0
sys_ret:
    SW r0, [r8+P_REGS+0]
    JMP resume

; Bloquea al proceso y hace que repita la llamada cuando lo despierten.
; SYSCALL ocupa 4 bytes, asi que alcanza con retroceder el pc guardado.
block_retry:
    LW r3, [r8+P_PC]
    ADDI r3, r3, -4
    SW r3, [r8+P_PC]
    LI r3, ST_BLOCKED
    SW r3, [r8+P_STATE]
    JMP schedule

sys_exit:
    MOV r1, r8
    CALL proc_free
    CALL wake_all
    JMP schedule

sys_putc:
    LW r9, [r8+P_OUT]
    CMPI r9, 0
    JNE pipe_putc
    LI r3, CONSOLE
    SB r1, [r3]
    JMP sys_ok

sys_getc:
    LW r9, [r8+P_IN]
    CMPI r9, 0
    JNE pipe_getc
    LI r3, wm_focus           ; mientras una ventana tiene el teclado,
    LW r3, [r3]               ; la terminal espera
    CMPI r3, 0
    JNE block_retry
    LI r3, KBD_DATA
    LW r0, [r3]
    CMPI r0, -1
    JNE sys_ret
    JMP block_retry

sys_yield:
    LI r0, 0
    SW r0, [r8+P_REGS+0]
    JMP schedule

sys_getpid:
    MOV r1, r8
    CALL pid_of
    JMP sys_ret

; spawn: r1 = nombre del programa, r2 = argumentos (o 0)
sys_spawn:
    LI r4, spio_in            ; las tuberias del que lo lanza: la shell no tiene
    LW r3, [r8+P_IN]          ; (teclado y consola), pero un programa que esta
    SW r3, [r4]               ; en una tuberia y lanza a otro (como) se la pasa
    LW r3, [r8+P_OUT]
    SW r3, [r4+4]
sys_spawn_any:
    MOV r9, r2
    LI r4, pw_lenient
    LI r3, 1
    SW r3, [r4]
    CALL path_leaf_nf
    LI r4, pw_lenient
    LI r3, 0
    SW r3, [r4]
    CMPI r0, 0
    JNE sys_err
    LI r2, argbuf
    LI r3, 0
    SB r3, [r2]
    CMPI r9, 0
    JEQ sys_spawn_go
    MOV r1, r9
    LI r2, argbuf
    LI r3, ARG_MAX
    CALL copy_user_str
    CMPI r0, 0
    JNE sys_err
sys_spawn_go:
    LI r4, path_slash         ; un nombre solo se busca primero en la raiz, donde
    LW r4, [r4]               ; estan los programas del sistema, y despues en la
    CMPI r4, 0                ; carpeta actual; una ruta, solo donde dice
    JEQ sys_spawn_root
    LI r4, pw_blocked         ; (y no por una carpeta en la que no se puede estar)
    LW r4, [r4]
    CMPI r4, 0
    JNE sys_err
    JMP sys_spawn_here
sys_spawn_root:
    LI r1, namebuf            ; si en la raiz hay un enlace por ruta, seguirlo
    LI r2, spawn_name         ; cambia el nombre buscado y la marca de carpeta
    CALL name_copy            ; vedada: se guardan para el segundo intento
    LI r4, pw_blocked
    LW r4, [r4]
    LI r5, spawn_blocked
    SW r4, [r5]
    LI r4, lk_parent
    LI r3, 0
    SW r3, [r4]
    LI r1, namebuf
    LI r2, argbuf
    CALL spawn_by_name
    CMPI r0, 0
    JGE sys_spawn_made
    MOV r9, r0
    LI r1, spawn_name
    LI r2, namebuf
    CALL name_copy
    LI r4, spawn_blocked
    LW r4, [r4]
    LI r5, pw_blocked
    SW r4, [r5]
    MOV r0, r9
    LW r3, [r8+P_CWD]
    CMPI r3, 0
    JEQ sys_ret
    LI r4, pw_blocked
    LW r4, [r4]
    CMPI r4, 0
    JNE sys_ret
    LI r4, lk_parent
    SW r3, [r4]
sys_spawn_here:
    LI r1, namebuf
    LI r2, argbuf
    CALL spawn_by_name
    CMPI r0, 0
    JLT sys_ret
sys_spawn_made:
    MOV r9, r0                ; el proceso nuevo hereda la carpeta y queda unido a sus tuberias
    ADD r4, r8, r9            ; (y el codigo que quedo en su lugar es de otro)
    LI r5, 0
    SB r5, [r4+P_CODES]
    MOV r1, r0
    CALL pcb_of
    LW r5, [r8+P_CWD]
    SW r5, [r0+P_CWD]
    LW r5, [r8+P_UID]
    SW r5, [r0+P_UID]
    SW r5, [r0+P_CALLER]
    SW r8, [r0+P_PARENT]
    LI r4, spawn_lent
    LW r5, [r4]
    CMPI r5, 0
    JLT sys_spawn_io
    SW r5, [r0+P_UID]
sys_spawn_io:
    LI r4, spio_in
    LW r5, [r4]
    SW r5, [r0+P_IN]
    CMPI r5, 0
    JEQ sys_spawn_out
    LW r6, [r5+PI_READERS]
    ADDI r6, r6, 1
    SW r6, [r5+PI_READERS]
sys_spawn_out:
    LW r5, [r4+4]
    SW r5, [r0+P_OUT]
    CMPI r5, 0
    JEQ sys_spawn_end
    LW r6, [r5+PI_WRITERS]
    ADDI r6, r6, 1
    SW r6, [r5+PI_WRITERS]
sys_spawn_end:
    CALL env_base             ; y una copia de las variables del que lo lanza
    MOV r3, r10
    LI r2, ENV_SIZE
    MUL r4, r9, r2
    LI r2, env_table
    ADD r4, r4, r2
    LI r5, ENV_SIZE/4
env_copy:
    LW r6, [r3]
    SW r6, [r4]
    ADDI r3, r3, 4
    ADDI r4, r4, 4
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE env_copy
    MOV r0, r9
    JMP sys_ret

; env_base: r10 = las variables del proceso que llama. Usa r0 a r2.
env_base:
    MOV r1, r8
    CALL pid_of
    LI r2, ENV_SIZE
    MUL r0, r0, r2
    LI r10, env_table
    ADD r10, r10, r0
    RET

; setenv: r1 = las variables ("NOMBRE=VALOR" con su 0, uno atras de otro, y
; un 0 mas al final), r2 = cuantos bytes (hasta ENV_SIZE). Reemplazan a las
; que tenia el proceso; las heredan los que lance despues.
sys_setenv:
    MOV r11, r1
    MOV r12, r2
    CMPI r12, 1
    JLT sys_err
    CMPI r12, ENV_SIZE
    JGT sys_err
    MOV r2, r11
    MOV r3, r12
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r11, r0
    CALL env_base
    MOV r1, r10
    LI r2, ENV_SIZE
    CALL memzero
    LI r5, 0
setenv_copy:
    ADD r6, r11, r5
    LB r2, [r6]
    ADD r6, r10, r5
    SB r2, [r6]
    ADDI r5, r5, 1
    CMP r5, r12
    JLT setenv_copy
    LI r2, ENV_SIZE-1         ; siempre termina
    ADD r6, r10, r2
    LI r2, 0
    SB r2, [r6]
    JMP sys_ok

; getenv: r1 = nombre, r2 = bufer de 48 bytes -> deja el valor y devuelve su
; largo, o -1 si no hay una variable con ese nombre. Con r1 = 0, r2 = bufer
; de ENV_SIZE bytes: deja todas, como las guarda setenv, y devuelve 0.
sys_getenv:
    MOV r11, r2
    CMPI r1, 0
    JEQ getenv_all
    LI r2, envname
    LI r3, 32
    CALL copy_user_str
    CMPI r0, 0
    JNE sys_err
    MOV r2, r11
    LI r3, 48
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r12, r0
    CALL env_base
    MOV r9, r10
    LI r13, ENV_SIZE
    ADD r13, r13, r10
ge_entry:
    CMP r9, r13
    JGEU sys_err
    LB r2, [r9]
    CMPI r2, 0
    JEQ sys_err
    LI r4, envname
ge_cmp:
    LB r2, [r4]
    CMPI r2, 0
    JEQ ge_name_end
    CMP r9, r13
    JGEU sys_err
    LB r3, [r9]
    CMP r2, r3
    JNE ge_skip
    ADDI r4, r4, 1
    ADDI r9, r9, 1
    JMP ge_cmp
ge_name_end:
    LB r3, [r9]
    CMPI r3, '='
    JNE ge_skip
    ADDI r9, r9, 1
    LI r5, 0
ge_copy:
    CMP r9, r13
    JGEU ge_done
    LB r2, [r9]
    CMPI r2, 0
    JEQ ge_done
    CMPI r5, 47
    JGE ge_done
    ADD r6, r12, r5
    SB r2, [r6]
    ADDI r5, r5, 1
    ADDI r9, r9, 1
    JMP ge_copy
ge_done:
    ADD r6, r12, r5
    LI r2, 0
    SB r2, [r6]
    MOV r0, r5
    JMP sys_ret
ge_skip:                      ; pasa al que sigue
    CMP r9, r13
    JGEU sys_err
    LB r2, [r9]
    ADDI r9, r9, 1
    CMPI r2, 0
    JNE ge_skip
    JMP ge_entry
getenv_all:
    MOV r2, r11
    LI r3, ENV_SIZE
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r12, r0
    CALL env_base
    LI r5, 0
ga_copy:
    ADD r6, r10, r5
    LB r2, [r6]
    ADD r6, r12, r5
    SB r2, [r6]
    ADDI r5, r5, 1
    CMPI r5, ENV_SIZE
    JLT ga_copy
    JMP sys_ok

sys_puts:
    LW r9, [r8+P_OUT]
    CMPI r9, 0
    JNE pipe_puts
    LW r4, [r8+P_BASE]
    LW r5, [r8+P_LIMIT]
    LI r6, CONSOLE
sys_puts_loop:
    CMP r1, r5
    JGEU sys_ok
    ADD r2, r4, r1
    LB r3, [r2]
    CMPI r3, 0
    JEQ sys_ok
    SB r3, [r6]
    ADDI r1, r1, 1
    JMP sys_puts_loop

; ------------------------------------------------------------
; Tuberias
; ------------------------------------------------------------
; Una tuberia es una cola de PIPE_BUF bytes. Un proceso creado con
; SYS_SPAWNIO puede tenerla como salida (lo que escribe con putc y puts va
; a la cola) o como entrada (getc saca de la cola en lugar del teclado).
; El que escribe en una cola llena y el que lee de una vacia se bloquean.
; Cuando ya nadie escribe, el que lee recibe -1; si vuelve a pedir, se lo
; termina. Al que escribe sin que nadie lea se lo termina.

; pipe_of: r1 = numero (1 a NPIPE) -> r0 = la tuberia, o 0 si no hay tal
pipe_of:
    CMPI r1, 1
    JLT pipe_of_bad
    CMPI r1, NPIPE
    JGT pipe_of_bad
    ADDI r0, r1, -1
    LI r2, PI_SIZE
    MUL r0, r0, r2
    LI r2, pipe_table
    ADD r0, r0, r2
    LW r2, [r0+PI_USED]
    CMPI r2, 0
    JEQ pipe_of_bad
    RET
pipe_of_bad:
    LI r0, 0
    RET

; pipe: crea una tuberia; devuelve su numero o -1
sys_pipe:
    LI r4, pipe_table
    LI r5, 1
sys_pipe_loop:
    LW r6, [r4+PI_USED]
    CMPI r6, 0
    JEQ sys_pipe_found
    ADDI r4, r4, PI_SIZE
    ADDI r5, r5, 1
    CMPI r5, NPIPE
    JLE sys_pipe_loop
    JMP sys_err
sys_pipe_found:
    LI r6, 1
    SW r6, [r4+PI_USED]
    SW r8, [r4+PI_OWNER]
    LI r6, 0
    SW r6, [r4+PI_READERS]
    SW r6, [r4+PI_WRITERS]
    SW r6, [r4+PI_HEAD]
    SW r6, [r4+PI_COUNT]
    MOV r0, r5
    JMP sys_ret

; pclose: r1 = tuberia. El que la creo la suelta: desde ahi vive mientras
; alguien la use, y recien entonces el que lee puede ver el final.
sys_pclose:
    CALL pipe_of
    CMPI r0, 0
    JEQ sys_err
    LW r2, [r0+PI_OWNER]
    CMP r2, r8
    JNE sys_err
    LI r2, 0
    SW r2, [r0+PI_OWNER]
    CALL pipe_gc
    CALL wake_all
    JMP sys_ok

; spawnio: como spawn, con r3 = entrada + 256 * salida (numeros de tuberia
; creadas por este proceso; 0 = el teclado o la consola).
sys_spawnio:
    MOV r9, r1
    MOV r10, r2
    LI r11, 0
    LI r12, 0
    LI r4, 255
    AND r1, r3, r4
    CMPI r1, 0
    JEQ sys_spawnio_out
    CALL pipe_of
    CMPI r0, 0
    JEQ sys_err
    LW r2, [r0+PI_OWNER]
    CMP r2, r8
    JNE sys_err
    MOV r11, r0
sys_spawnio_out:
    LI r4, 256
    DIV r1, r3, r4
    CMPI r1, 0
    JEQ sys_spawnio_go
    CALL pipe_of
    CMPI r0, 0
    JEQ sys_err
    LW r2, [r0+PI_OWNER]
    CMP r2, r8
    JNE sys_err
    MOV r12, r0
sys_spawnio_go:
    LI r4, spio_in
    SW r11, [r4]
    SW r12, [r4+4]
    MOV r1, r9
    MOV r2, r10
    JMP sys_spawn_any

; piped: r1 = 0 pregunta por la entrada, otro valor por la salida.
; Devuelve 1 si es una tuberia.
sys_piped:
    LW r0, [r8+P_IN]
    CMPI r1, 0
    JEQ sys_piped_ret
    LW r0, [r8+P_OUT]
sys_piped_ret:
    CMPI r0, 0
    JEQ sys_ret
    LI r0, 1
    JMP sys_ret

; pipe_put: r9 = tuberia, r1 = byte. Devuelve en r0: 0 entro, 1 esta
; llena, 2 ya no la lee nadie. Conserva r1 y de r7 en adelante.
pipe_put:
    LW r2, [r9+PI_READERS]
    CMPI r2, 0
    JNE pipe_put_room
    LW r2, [r9+PI_OWNER]      ; el que la creo todavia puede darle un lector
    CMPI r2, 0
    JNE pipe_put_room
    LI r0, 2
    RET
pipe_put_room:
    LW r2, [r9+PI_COUNT]
    CMPI r2, PIPE_BUF
    JLT pipe_put_do
    LI r0, 1
    RET
pipe_put_do:
    LW r3, [r9+PI_HEAD]
    ADD r3, r3, r2
    LI r0, PIPE_BUF-1
    AND r3, r3, r0
    ADD r3, r3, r9
    SB r1, [r3+PI_BUF]
    ADDI r3, r2, 1
    SW r3, [r9+PI_COUNT]
    LI r0, 0
    CMPI r2, 0                ; estaba vacia: puede haber alguien esperando
    JNE pipe_put_ret
    CALL wake_all
pipe_put_ret:
    RET

pipe_putc:
    CALL pipe_put
    CMPI r0, 0
    JEQ sys_ok
    CMPI r0, 1
    JEQ block_retry
pipe_broken:                  ; termina al proceso sin decir nada
    MOV r1, r8
    CALL proc_free
    CALL wake_all
    JMP schedule

pipe_puts:
    MOV r11, r1               ; r11 = el texto; r10 = por donde va,
    LW r10, [r8+P_PUTS]       ; contando lo que entro antes de bloquearse
    ADD r10, r10, r11
pipe_puts_loop:
    LW r5, [r8+P_LIMIT]
    CMP r10, r5
    JGEU pipe_puts_end
    LW r4, [r8+P_BASE]
    ADD r2, r4, r10
    LB r1, [r2]
    CMPI r1, 0
    JEQ pipe_puts_end
    CALL pipe_put
    CMPI r0, 0
    JNE pipe_puts_stop
    ADDI r10, r10, 1
    JMP pipe_puts_loop
pipe_puts_end:
    LI r2, 0
    SW r2, [r8+P_PUTS]
    JMP sys_ok
pipe_puts_stop:
    CMPI r0, 2
    JEQ pipe_broken
    SUB r10, r10, r11         ; al despertar sigue desde donde quedo
    SW r10, [r8+P_PUTS]
    JMP block_retry

pipe_getc:
    LW r2, [r9+PI_COUNT]
    CMPI r2, 0
    JEQ pipe_getc_empty
    LW r3, [r9+PI_HEAD]
    ADD r4, r3, r9
    LB r0, [r4+PI_BUF]
    LI r4, 255
    AND r0, r0, r4
    ADDI r3, r3, 1
    LI r4, PIPE_BUF-1
    AND r3, r3, r4
    SW r3, [r9+PI_HEAD]
    ADDI r3, r2, -1
    SW r3, [r9+PI_COUNT]
    CMPI r2, PIPE_BUF         ; estaba llena: puede haber alguien esperando
    JNE sys_ret
    CALL wake_all
    JMP sys_ret
pipe_getc_empty:
    LW r2, [r9+PI_WRITERS]
    CMPI r2, 0
    JNE block_retry
    LW r2, [r9+PI_OWNER]      ; el que la creo todavia puede darle un escritor
    CMPI r2, 0
    JNE block_retry
    LW r2, [r8+P_EOF]
    CMPI r2, 0
    JNE pipe_broken           ; ya se le aviso y siguio pidiendo
    LI r2, 1
    SW r2, [r8+P_EOF]
    JMP sys_err

; pipe_gc: libera las tuberias que ya no tienen a nadie.
pipe_gc:
    LI r4, pipe_table
    LI r5, NPIPE
pipe_gc_loop:
    LW r6, [r4+PI_OWNER]
    CMPI r6, 0
    JNE pipe_gc_next
    LW r6, [r4+PI_READERS]
    CMPI r6, 0
    JNE pipe_gc_next
    LW r6, [r4+PI_WRITERS]
    CMPI r6, 0
    JNE pipe_gc_next
    SW r6, [r4+PI_USED]
pipe_gc_next:
    ADDI r4, r4, PI_SIZE
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE pipe_gc_loop
    RET

; pipe_drop: r1 = PCB que termina. Suelta sus puntas y las tuberias que
; habia creado. Conserva r1.
pipe_drop:
    LW r4, [r1+P_IN]
    CMPI r4, 0
    JEQ pipe_drop_out
    LW r5, [r4+PI_READERS]
    ADDI r5, r5, -1
    SW r5, [r4+PI_READERS]
    LI r5, 0
    SW r5, [r1+P_IN]
pipe_drop_out:
    LW r4, [r1+P_OUT]
    CMPI r4, 0
    JEQ pipe_drop_own
    LW r5, [r4+PI_WRITERS]
    ADDI r5, r5, -1
    SW r5, [r4+PI_WRITERS]
    LI r5, 0
    SW r5, [r1+P_OUT]
pipe_drop_own:
    LI r4, pipe_table
    LI r5, NPIPE
pipe_drop_loop:
    LW r6, [r4+PI_OWNER]
    CMP r6, r1
    JNE pipe_drop_next
    LI r6, 0
    SW r6, [r4+PI_OWNER]
pipe_drop_next:
    ADDI r4, r4, PI_SIZE
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE pipe_drop_loop
    JMP pipe_gc

; pipe_kill_all: termina a todos los procesos unidos a una tuberia.
pipe_kill_all:
    PUSH r9
    PUSH r10
    LI r9, proc_table
    LI r10, NPROC
pipe_kill_loop:
    LW r2, [r9+P_STATE]
    CMPI r2, ST_FREE
    JEQ pipe_kill_next
    LW r2, [r9+P_IN]
    LW r3, [r9+P_OUT]
    OR r2, r2, r3
    CMPI r2, 0
    JEQ pipe_kill_next
    PUSH r9
    PUSH r10
    LI r2, X_CTRLC
    SW r2, [r9+P_CODE]
    MOV r1, r9
    CALL proc_free
    POP r10
    POP r9
pipe_kill_next:
    ADDI r9, r9, P_SIZE
    ADDI r10, r10, -1
    CMPI r10, 0
    JNE pipe_kill_loop
    POP r10
    POP r9
    RET

sys_wait:
    CMPI r1, NPROC
    JGEU sys_err
    CALL pcb_of
    CMP r0, r8
    JEQ sys_err
    LW r3, [r0+P_STATE]
    CMPI r3, ST_FREE
    JEQ sys_ok
    LW r3, [r0+P_PARENT]      ; se espera a un proceso que uno lanzo. Si en ese
    CMP r3, r8                ; lugar ya hay otro (el que uno lanzo termino y el
    JNE sys_ok                ; numero se volvio a usar), no hay que esperar mas
    JMP block_retry

; code: r1 = 0 a 255: con que codigo va a terminar este proceso
sys_code:
    CMPI r1, 256
    JGEU sys_err
    SW r1, [r8+P_CODE]
    JMP sys_ok

; child: r1 = pid de un proceso que este lanzo y ya termino -> su codigo
sys_child:
    CMPI r1, NPROC
    JGEU sys_err
    MOV r9, r1
    CALL pcb_of
    LW r3, [r0+P_STATE]
    CMPI r3, ST_FREE
    JEQ child_code
    LW r3, [r0+P_PARENT]      ; si es suyo y sigue corriendo, todavia no tiene
    CMP r3, r8
    JEQ sys_err
child_code:
    ADD r9, r9, r8
    LB r0, [r9+P_CODES]
    JMP sys_ret

; intr: 1 si se apreto Ctrl+C desde la ultima vez que se pregunto
sys_intr:
    LW r0, [r8+P_INT]
    LI r3, 0
    SW r3, [r8+P_INT]
    JMP sys_ret

sys_kill:
    CMPI r1, 2                ; idle (0) y la shell (1) no se pueden terminar
    JLT sys_err
    CMPI r1, NPROC
    JGEU sys_err
    CALL pcb_of
    MOV r9, r0
    LW r3, [r9+P_STATE]
    CMPI r3, ST_FREE
    JEQ sys_err
    LW r4, [r8+P_UID]         ; cada uno termina lo suyo; el sistema, lo de cualquiera
    CMPI r4, 0
    JEQ kill_go
    LW r5, [r9+P_UID]
    CMP r4, r5
    JNE sys_err
    LW r5, [r9+P_CALLER]      ; ni lo que lanzo el sistema para el: el como que
    CMPI r5, 0                ; sostiene su sesion
    JEQ sys_err
kill_go:
    LI r2, X_KILLED
    SW r2, [r9+P_CODE]
    MOV r1, r9
    CALL proc_free
    CALL wake_all
    CMP r9, r8
    JEQ schedule
    JMP sys_ok

sys_ps:
    LI r1, str_ps_head
    CALL kputs
    LI r9, proc_table
    LI r10, 0
sys_ps_loop:
    LW r2, [r9+P_STATE]
    CMPI r2, ST_FREE
    JEQ sys_ps_next
    LI r1, str_ps_pad
    CALL kputs
    MOV r1, r10
    CALL kputdec
    LI r1, str_ps_running
    CMP r9, r8
    JEQ sys_ps_state
    LI r1, str_ps_ready
    LW r2, [r9+P_STATE]
    CMPI r2, ST_READY
    JEQ sys_ps_state
    LI r1, str_ps_blocked
sys_ps_state:
    CALL kputs
    ADDI r1, r9, P_NAME
    CALL kputs
    LI r1, str_nl
    CALL kputs
sys_ps_next:
    ADDI r9, r9, P_SIZE
    ADDI r10, r10, 1
    CMPI r10, NPROC
    JNE sys_ps_loop
    JMP sys_ok

sys_memfree:
    LI r0, 0
    LI r1, free_head
    LW r1, [r1]
sys_memfree_loop:
    CMPI r1, 0
    JEQ sys_ret
    LW r2, [r1]
    ADD r0, r0, r2
    LW r1, [r1+4]
    JMP sys_memfree_loop

sys_ticks:
    LI r1, ticks
    LW r0, [r1]
    JMP sys_ret

; ------------------------------------------------------------
; Red
; Una trama lleva: maquina de destino, maquina de origen, puerto de
; destino, puerto de origen, suma de control (2 bytes) y hasta NET_DATA
; bytes de datos. La suma cubre todo lo demas y el largo. El origen lo
; pone el kernel: un programa no puede hacerse pasar por otro.
; Cada proceso puede tener un puerto, con lugar para NQ paquetes.
; ------------------------------------------------------------

; net_sum: r1 = trama, r2 = largo -> r0 = suma de 16 bits (sin los bytes 4 y 5)
net_sum:
    MOV r0, r2
    LI r5, 0
    LI r3, 0
ns_loop:
    CMP r3, r2
    JGE ns_done
    CMPI r3, 4
    JEQ ns_next
    CMPI r3, 5
    JEQ ns_next
    ADD r4, r1, r3
    LB r4, [r4]
    ADD r0, r0, r4
    ADD r5, r5, r0            ; segunda suma: nota si dos bytes cambian de lugar
ns_next:
    ADDI r3, r3, 1
    JMP ns_loop
ns_done:
    LI r3, 8
    SHL r5, r5, r3
    XOR r0, r0, r5
    LI r3, 0xFFFF
    AND r0, r0, r3
    RET

; net_find: r1 = numero de puerto (0 busca una entrada libre) -> r0 = entrada o 0
net_find:
    LI r0, net_ports
    LI r2, NPORT
nf_loop:
    LW r3, [r0+N_PORT]
    CMP r3, r1
    JEQ nf_done
    ADDI r0, r0, N_SIZE
    ADDI r2, r2, -1
    CMPI r2, 0
    JNE nf_loop
    LI r0, 0
nf_done:
    RET

; net_owned: r1 = PCB -> r0 = la entrada de su puerto, o 0 si no abrio ninguno
net_owned:
    LI r0, net_ports
    LI r2, NPORT
no_loop:
    LW r3, [r0+N_PORT]
    CMPI r3, 0
    JEQ no_next
    LW r3, [r0+N_OWNER]
    CMP r3, r1
    JEQ no_done
no_next:
    ADDI r0, r0, N_SIZE
    ADDI r2, r2, -1
    CMPI r2, 0
    JNE no_loop
    LI r0, 0
no_done:
    RET

; net_poll: pasa las tramas que tenga la placa a la cola del puerto que
; corresponda. Se descartan las que no son para esta maquina, las que
; tienen mal la suma, las de un puerto que nadie abrio y las que no entran.
net_poll:
    LI r1, NET_RX_LEN
    LW r6, [r1]               ; r6 = largo de la proxima trama
    CMPI r6, 0
    JEQ np_done
    LI r1, NET_RX_ADDR
    LI r2, net_buf
    SW r2, [r1]               ; la copia a net_buf y la saca de la placa
    CMPI r6, NET_HDR
    JLT net_poll
    CMPI r6, NET_FRAME
    JGT net_poll
    LI r1, NET_ADDR
    LW r2, [r1]
    LI r1, net_buf
    LB r3, [r1]
    CMP r3, r2
    JEQ np_mine
    CMPI r3, 255              ; para todas
    JNE net_poll
np_mine:
    MOV r2, r6
    CALL net_sum
    LI r1, net_buf
    LB r3, [r1+4]
    LB r4, [r1+5]
    LI r5, 8
    SHL r4, r4, r5
    OR r3, r3, r4
    CMP r3, r0
    JNE net_poll              ; llego danada
    LB r1, [r1+2]
    CMPI r1, 0
    JEQ net_poll
    CALL net_find
    CMPI r0, 0
    JEQ net_poll              ; nadie abrio ese puerto
    LW r2, [r0+N_COUNT]
    CMPI r2, NQ
    JGE net_poll              ; cola llena
    LW r3, [r0+N_HEAD]
    ADD r3, r3, r2
    LI r4, NQ
    MOD r3, r3, r4
    LI r4, Q_SIZE
    MUL r3, r3, r4
    ADD r3, r3, r0
    ADDI r3, r3, N_Q          ; r3 = lugar del paquete en la cola
    ADDI r2, r2, 1
    SW r2, [r0+N_COUNT]
    LI r4, NET_HDR
    SUB r4, r6, r4            ; r4 = bytes de datos
    SW r4, [r3+Q_LEN]
    LI r1, net_buf
    LB r2, [r1+1]
    LI r5, 8
    SHL r2, r2, r5
    LB r5, [r1+3]
    OR r2, r2, r5
    SW r2, [r3+Q_SRC]         ; de donde vino: maquina * 256 + puerto
    ADDI r1, r1, NET_HDR
    ADDI r3, r3, Q_DATA
np_copy:
    CMPI r4, 0
    JLE net_poll
    LB r5, [r1]
    SB r5, [r3]
    ADDI r1, r1, 1
    ADDI r3, r3, 1
    ADDI r4, r4, -1
    JMP np_copy
np_done:
    RET

; Interrupcion de la placa de red: llego una trama.
net_irq:
    CALL net_poll
    CALL wake_all
    JMP schedule

; net_timeouts: despierta a los procesos cuya espera de red ya vencio.
net_timeouts:
    LI r1, ticks
    LW r1, [r1]
    LI r5, CLOCK
    LW r5, [r5]
    LI r2, proc_table
    LI r3, NPROC
nt_loop:
    LW r4, [r2+P_STATE]
    CMPI r4, ST_BLOCKED
    JNE nt_next
    LW r4, [r2+P_SLEEP]       ; los que duermen se despiertan por el reloj
    CMPI r4, 0
    JEQ nt_net
    SUB r4, r5, r4
    CMPI r4, 0
    JGE nt_wake
nt_net:
    LW r4, [r2+P_WAIT]
    CMPI r4, 0
    JEQ nt_next
    CMP r1, r4
    JLT nt_next
nt_wake:
    LI r4, ST_READY
    SW r4, [r2+P_STATE]
nt_next:
    ADDI r2, r2, P_SIZE
    ADDI r3, r3, -1
    CMPI r3, 0
    JNE nt_loop
    RET

; r1 = puerto de 1 a 127, o 0 para que el kernel elija uno de 128 a 254.
; Devuelve maquina * 256 + puerto.
sys_nopen:
    MOV r9, r1
    MOV r1, r8
    CALL net_owned
    CMPI r0, 0
    JNE sys_err               ; un puerto por proceso
    LI r1, NET_ADDR
    LW r1, [r1]
    CMPI r1, 0
    JEQ sys_err               ; la maquina no esta en ninguna red
    CMPI r9, 0
    JNE nopen_fixed
    LI r10, 127
nopen_try:
    LI r1, net_next           ; van rotando: uno recien cerrado no se repite enseguida
    LW r9, [r1]
    ADDI r9, r9, 1
    CMPI r9, 255
    JLT nopen_keep
    LI r9, 128
nopen_keep:
    SW r9, [r1]
    MOV r1, r9
    CALL net_find
    CMPI r0, 0
    JEQ nopen_free
    ADDI r10, r10, -1
    CMPI r10, 0
    JNE nopen_try
    JMP sys_err
nopen_fixed:
    CMPI r9, 1
    JLT sys_err
    CMPI r9, 127
    JGT sys_err
    MOV r1, r9
    CALL net_find
    CMPI r0, 0
    JNE sys_err               ; lo tiene otro proceso
nopen_free:
    LI r1, 0
    CALL net_find
    CMPI r0, 0
    JEQ sys_err               ; no quedan entradas
    SW r9, [r0+N_PORT]
    SW r8, [r0+N_OWNER]
    LI r1, 0
    SW r1, [r0+N_COUNT]
    SW r1, [r0+N_HEAD]
    LI r1, -1
    SW r1, [r0+N_SRC]
    LI r1, NET_ADDR
    LW r0, [r1]
    LI r1, 8
    SHL r0, r0, r1
    OR r0, r0, r9
    JMP sys_ret

; r1 = destino (maquina * 256 + puerto), r2 = datos, r3 = cuantos (0 a NET_DATA)
sys_nsend:
    MOV r9, r1
    MOV r10, r3
    CMPI r3, 0
    JLT sys_err
    CMPI r3, NET_DATA
    JGT sys_err
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r11, r0
    MOV r1, r8
    CALL net_owned
    CMPI r0, 0
    JEQ sys_err               ; primero hay que abrir un puerto
    LW r12, [r0+N_PORT]
    LI r1, net_buf
    LI r2, 8
    SHR r3, r9, r2
    SB r3, [r1]
    LI r3, NET_ADDR
    LW r3, [r3]
    SB r3, [r1+1]
    SB r9, [r1+2]
    SB r12, [r1+3]
    ADDI r2, r1, NET_HDR
    MOV r3, r10
nsend_copy:
    CMPI r3, 0
    JLE nsend_sum
    LB r4, [r11]
    SB r4, [r2]
    ADDI r11, r11, 1
    ADDI r2, r2, 1
    ADDI r3, r3, -1
    JMP nsend_copy
nsend_sum:
    ADDI r10, r10, NET_HDR
    LI r1, net_buf
    MOV r2, r10
    CALL net_sum
    LI r1, net_buf
    SB r0, [r1+4]
    LI r2, 8
    SHR r0, r0, r2
    SB r0, [r1+5]
    LI r2, NET_TX_ADDR
    SW r1, [r2]
    LI r2, NET_TX_LEN
    SW r10, [r2]              ; sale
    JMP sys_ok

; r1 = bufer, r2 = lugar que tiene, r3 = tics que espera si no hay nada
; (0 no espera). Devuelve los bytes recibidos, o -1 si no llego nada.
sys_nrecv:
    CALL net_poll
    MOV r1, r8
    CALL net_owned
    CMPI r0, 0
    JEQ nrecv_fail
    MOV r9, r0
    LW r4, [r9+N_COUNT]
    CMPI r4, 0
    JNE nrecv_take
    LW r4, [r8+P_REGS+12]
    CMPI r4, 0
    JLE nrecv_fail
    LI r6, ticks
    LW r6, [r6]
    LW r5, [r8+P_WAIT]
    CMPI r5, 0
    JNE nrecv_wait
    ADD r5, r6, r4            ; primera vez: anota hasta cuando espera
    SW r5, [r8+P_WAIT]
    JMP block_retry
nrecv_wait:
    CMP r6, r5
    JLT block_retry
nrecv_fail:
    LI r4, 0
    SW r4, [r8+P_WAIT]
    JMP sys_err
nrecv_take:
    LI r4, 0
    SW r4, [r8+P_WAIT]
    LW r5, [r9+N_HEAD]
    LI r4, Q_SIZE
    MUL r10, r5, r4
    ADD r10, r10, r9
    ADDI r10, r10, N_Q        ; r10 = el paquete
    ADDI r5, r5, 1
    LI r4, NQ
    MOD r5, r5, r4
    SW r5, [r9+N_HEAD]
    LW r4, [r9+N_COUNT]
    ADDI r4, r4, -1
    SW r4, [r9+N_COUNT]
    LW r4, [r10+Q_SRC]
    SW r4, [r9+N_SRC]
    LW r2, [r8+P_REGS+4]
    LW r3, [r8+P_REGS+8]
    CMPI r3, 0
    JLT sys_err
    LW r4, [r10+Q_LEN]
    CMP r3, r4
    JLE nrecv_len
    MOV r3, r4                ; lo que no entra en el bufer se pierde
nrecv_len:
    MOV r11, r3
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r1, r0
    ADDI r10, r10, Q_DATA
    MOV r3, r11
nrecv_copy:
    CMPI r3, 0
    JLE nrecv_done
    LB r4, [r10]
    SB r4, [r1]
    ADDI r10, r10, 1
    ADDI r1, r1, 1
    ADDI r3, r3, -1
    JMP nrecv_copy
nrecv_done:
    MOV r0, r11
    JMP sys_ret

; Devuelve de donde vino el ultimo paquete recibido: maquina * 256 + puerto.
sys_nsrc:
    MOV r1, r8
    CALL net_owned
    CMPI r0, 0
    JEQ sys_err
    LW r0, [r0+N_SRC]
    JMP sys_ret

; ------------------------------------------------------------
; Juegos: dibujos (sprites), mando, reloj y cuadro retenido
; ------------------------------------------------------------

; sys_sprite: r1 -> x, y, ancho, alto, datos, escala.
; Los datos son ancho por alto bytes, un color cada uno; el 0 no se pinta.
; Cada punto del dibujo ocupa escala por escala puntos de la pantalla.
sys_sprite:
    LI r4, gfx_owner
    LW r4, [r4]
    CMP r4, r8
    JNE sys_err
    MOV r2, r1
    LI r3, 24
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r6, r0
    LW r10, [r6]              ; r10 = x
    LW r11, [r6+4]            ; r11 = y
    LW r12, [r6+8]            ; r12 = ancho
    LW r13, [r6+12]           ; r13 = alto
    LW r9, [r6+20]            ; r9 = escala
    CMPI r12, 1
    JLT sys_err
    CMPI r12, SPR_MAX
    JGT sys_err
    CMPI r13, 1
    JLT sys_err
    CMPI r13, SPR_MAX
    JGT sys_err
    CMPI r9, 1
    JLT sys_err
    CMPI r9, SPR_SCALE
    JGT sys_err
    LI r0, COORD_MAX
    CMP r10, r0
    JGT sys_err
    CMP r11, r0
    JGT sys_err
    LI r0, -COORD_MAX
    CMP r10, r0
    JLT sys_err
    CMP r11, r0
    JLT sys_err
    LW r2, [r6+16]
    MUL r3, r12, r13
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r2, r0                ; r2 = los datos
    CMPI r10, 0               ; si no entra entero en la pantalla, va punto
    JLT sp_slow               ; por punto y recortado
    CMPI r11, 0
    JLT sp_slow
    MUL r3, r12, r9
    ADD r3, r3, r10
    CMPI r3, SCREEN_W
    JGT sp_slow
    MUL r3, r13, r9
    ADD r3, r3, r11
    CMPI r3, SCREEN_H
    JGT sp_slow
    LI r5, SCREEN_W
    MUL r5, r5, r11
    ADD r5, r5, r10
    LI r3, FB_ADDR
    ADD r5, r5, r3            ; r5 = donde empieza en la pantalla
sp_row:                       ; cada fila del dibujo se pinta "escala" veces
    MOV r6, r9
sp_rep:
    MOV r1, r5
    MOV r4, r2
    MOV r7, r12
sp_px:
    LB r0, [r4]
    CMPI r0, 0
    JEQ sp_skip
    CMPI r9, 2
    JNE sp_any
    SB r0, [r1]
    SB r0, [r1+1]
    JMP sp_skip
sp_any:
    MOV r3, r9
    MOV r11, r1
sp_fill:
    SB r0, [r11]
    ADDI r11, r11, 1
    ADDI r3, r3, -1
    CMPI r3, 0
    JNE sp_fill
sp_skip:
    ADD r1, r1, r9
    ADDI r4, r4, 1
    ADDI r7, r7, -1
    CMPI r7, 0
    JNE sp_px
    ADDI r5, r5, SCREEN_W
    ADDI r6, r6, -1
    CMPI r6, 0
    JNE sp_rep
    ADD r2, r2, r12
    ADDI r13, r13, -1
    CMPI r13, 0
    JNE sp_row
    JMP sys_ok
sp_slow:
    LI r1, spr_s
    SW r9, [r1]               ; escala
    SW r2, [r1+4]             ; por donde van los datos
    LI r3, 0
    SW r3, [r1+12]            ; fila
sps_y:
    LI r1, spr_s
    LI r3, 0
    SW r3, [r1+8]             ; columna
sps_x:
    LI r6, spr_s
    LW r7, [r6+4]
    LB r5, [r7]
    ADDI r7, r7, 1
    SW r7, [r6+4]
    CMPI r5, 0
    JEQ sps_next
    LW r3, [r6]
    LW r1, [r6+8]
    MUL r1, r1, r3
    ADD r1, r1, r10
    LW r2, [r6+12]
    MUL r2, r2, r3
    ADD r2, r2, r11
    MOV r4, r3
    LI r9, screen_surface
    CALL draw_rect
sps_next:
    LI r6, spr_s
    LW r1, [r6+8]
    ADDI r1, r1, 1
    SW r1, [r6+8]
    CMP r1, r12
    JLT sps_x
    LW r1, [r6+12]
    ADDI r1, r1, 1
    SW r1, [r6+12]
    CMP r1, r13
    JLT sps_y
    JMP sys_ok

; sys_pad: r1 = 1 pide el mando y devuelve los botones apretados; 0 lo deja.
; Mientras un proceso tiene el mando, las teclas no llegan a la terminal.
sys_pad:
    LI r4, pad_owner
    LW r5, [r4]
    CMPI r1, 0
    JEQ pad_off
    CMPI r1, 1
    JNE sys_err
    CMPI r5, 0
    JEQ pad_take
    CMP r5, r8
    JNE sys_err               ; lo tiene otro proceso
pad_take:
    SW r8, [r4]
    LI r1, PAD
    LW r0, [r1]
    JMP sys_ret
pad_off:
    CMP r5, r8
    JNE sys_err
    LI r5, 0
    SW r5, [r4]
    JMP sys_ok

; sys_millis: milisegundos desde que arranco la maquina.
sys_millis:
    LI r1, CLOCK
    LW r0, [r1]
    JMP sys_ret

; sys_sleep: r1 = milisegundos (hasta un minuto). La hora de despertar queda
; en el PCB: cada vez que algo despierta al proceso, la llamada se repite y
; vuelve a dormir si todavia no es la hora.
sys_sleep:
    LI r4, CLOCK
    LW r4, [r4]
    LW r5, [r8+P_SLEEP]
    CMPI r5, 0
    JNE sleep_check
    CMPI r1, 0
    JLE sys_ok
    LI r5, SLEEP_MAX
    CMP r1, r5
    JLE sleep_len
    MOV r1, r5
sleep_len:
    ADD r5, r4, r1
    CMPI r5, 0
    JNE sleep_set
    LI r5, 1                  ; el 0 quiere decir "no duerme"
sleep_set:
    SW r5, [r8+P_SLEEP]
    JMP block_retry
sleep_check:
    SUB r4, r4, r5
    CMPI r4, 0
    JLT block_retry
    LI r5, 0
    SW r5, [r8+P_SLEEP]
    JMP sys_ok

; sys_flip: r1 = 1 muestra lo dibujado hasta ahora y retiene ese cuadro
; hasta la proxima vez; 0 vuelve a mostrar la pantalla en vivo.
sys_flip:
    LI r4, gfx_owner
    LW r4, [r4]
    CMP r4, r8
    JNE sys_err
    CMPI r1, 0
    JEQ flip_set
    CMPI r1, 1
    JNE sys_err
flip_set:
    LI r4, VIDEO_SYNC
    SW r1, [r4]
    JMP sys_ok

; ------------------------------------------------------------
; Llamadas de archivos
; ------------------------------------------------------------

; open: r1 = nombre, r2 = modo (0 leer, 1 escribir desde cero, 2 agregar al
; final, 3 cambiar: leer y escribir sobre lo que hay) -> descriptor
sys_open:
    MOV r12, r2
    CMPI r12, 4
    JGEU sys_err
    CALL path_leaf
    CMPI r0, 0
    JNE sys_err
    LI r9, ftable             ; busca un lugar en la tabla de abiertos
    LI r5, NFILES
open_slot:
    LW r6, [r9+F_USED]
    CMPI r6, 0
    JEQ open_lookup
    ADDI r9, r9, F_SIZE
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE open_slot
    JMP sys_err
open_lookup:
    LI r1, namebuf
    CALL fs_lookup
    MOV r10, r0               ; r10 = entrada de directorio, o 0
    CMPI r10, 0
    JEQ open_kind_ok
    CALL entry_resolve        ; si es otro nombre de un archivo, se abre el archivo
    CMPI r0, 0
    JNE sys_err
    LB r6, [r10+D_KIND]       ; una carpeta no se abre como archivo
    CMPI r6, 0
    JNE sys_err
open_kind_ok:
    CMPI r12, 0
    JNE open_write
    CMPI r10, 0
    JEQ sys_err
    MOV r1, r10               ; ni uno privado de otro usuario
    LI r2, 0
    CALL entry_may
    CMPI r0, 0
    JEQ sys_err
    MOV r1, r10               ; no se lee un archivo que alguien esta escribiendo:
    CALL entry_writer         ; el que lee de uno que crece no terminaria nunca
    CMPI r0, 0
    JNE sys_err
    JMP open_start
open_write:
    CMPI r10, 0
    JNE open_exists
    CMPI r12, 3               ; cambiar no crea: el archivo tiene que estar
    JEQ sys_err
    JMP open_create
open_exists:
    MOV r1, r10               ; no se escribe en el archivo de otro (salvo que
    LI r2, 1                  ; sea compartido)
    CALL entry_may
    CMPI r0, 0
    JEQ sys_err
    LB r6, [r10+D_LOCK]       ; ni uno de solo lectura
    LI r5, L_LOCK
    AND r6, r6, r5
    CMPI r6, 0
    JNE sys_err
    LB r6, [r10+D_LOCK]       ; un programa que se abre para escribir deja de
    LI r5, L_LENT             ; estar prestado: nadie le cambia el contenido a
    AND r5, r6, r5            ; algo que corre con el usuario de otro
    CMPI r5, 0
    JEQ open_own
    LI r5, 0xBF
    AND r6, r6, r5
    SB r6, [r10+D_LOCK]
    PUSH r9
    PUSH r10
    PUSH r12
    CALL fs_flush
    POP r12
    POP r10
    POP r9
open_own:
    MOV r1, r10               ; no se pisa un archivo que alguien tiene abierto
    CALL entry_open
    CMPI r0, 0
    JNE sys_err
    CMPI r12, 2
    JEQ open_append
    CMPI r12, 3
    JNE open_empty
    LW r11, [r10+D_SIZE]      ; cambiar: queda todo como esta, parado al principio
    CMPI r11, 0               ; (un tamano negativo es un disco danado)
    JLT sys_err
    JMP open_start
open_empty:
    LW r1, [r10+D_FIRST]
    CALL fs_free_chain
    JMP open_reset
open_append:                  ; lo que hay queda: se escribe desde el final
    LW r11, [r10+D_SIZE]
    CMPI r11, 0
    JLT sys_err
    CALL file_walk
    CMPI r0, 0
    JEQ sys_err
    CMPI r0, 3                ; la cadena no llega hasta el tamano: un disco danado
    JEQ sys_err
    JMP open_fill
open_create:
    LI r1, lk_parent          ; para crear hay que poder cambiar la carpeta
    LW r1, [r1]
    CALL dir_may
    CMPI r0, 0
    JEQ sys_err
    LI r10, dir_cache
    LI r5, fs_entries
    LW r5, [r5]
open_dir:
    LB r6, [r10+D_USED]
    CMPI r6, 1
    JNE open_new
    ADDI r10, r10, D_ENTRY
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE open_dir
    JMP sys_err               ; directorio lleno
open_new:
    MOV r1, r10
    LI r2, D_ENTRY
    CALL memzero
    LI r1, namebuf
    MOV r2, r10
    LI r3, NAME_MAX-1
    CALL strncpy
    LI r3, 1
    SW r3, [r10+D_USED]
    LI r4, cur_uid            ; el que lo crea es el dueno
    LW r4, [r4]
    ADD r4, r4, r4
    SB r4, [r10+D_LOCK]
    LI r3, lk_parent
    LW r3, [r3]
    SB r3, [r10+D_PARENT]
open_reset:
    LI r3, 0
    SW r3, [r10+D_SIZE]
    SW r3, [r10+D_FIRST]
    CALL date_stamp
    CALL fs_flush
open_start:
    LI r11, 0                 ; r11 = posicion, r13 = el sector donde cae
    LI r13, 0
open_fill:
    LI r3, 1
    SW r3, [r9+F_USED]
    SW r8, [r9+F_OWNER]
    SW r10, [r9+F_ENTRY]
    CMPI r12, 2               ; agregar queda como escritura (1) y cambiar como 2
    JLT open_mode
    ADDI r12, r12, -1
open_mode:
    SW r12, [r9+F_MODE]
    SW r11, [r9+F_POS]
    SW r13, [r9+F_SECTOR]
    LI r1, ftable
    SUB r0, r9, r1
    LI r1, F_SIZE
    DIV r0, r0, r1
    JMP sys_ret

; seek: r1 = descriptor, r2 = posicion, o -1 para ir al final -> la posicion
; donde quedo. Leyendo (modo 0) va de 0 al tamano. Cambiando (modo 3) puede
; pasar del final, hasta el tamano del disco: el archivo no crece por eso,
; pero lo que se escriba ahi deja un hueco antes, que no ocupa sectores y se
; lee como ceros. No vale para escribir en orden (modos 1 y 2).
sys_seek:
    MOV r12, r2
    CALL fd_slot
    CMPI r0, 0
    JEQ sys_err
    MOV r9, r0
    LW r4, [r9+F_MODE]
    CMPI r4, 1
    JEQ sys_err
    LW r10, [r9+F_ENTRY]
    LW r5, [r10+D_SIZE]
    MOV r11, r12
    CMPI r12, -1
    JNE seek_at
    MOV r11, r5
seek_at:
    CMPI r11, 0
    JLT sys_err
    CMP r11, r5
    JLE seek_walk
    CMPI r4, 2                ; mas alla del final, solo cambiando
    JNE sys_err
    LI r6, fs_total
    LW r6, [r6]
    LI r7, 9
    SHL r6, r6, r7
    CMP r11, r6
    JGT sys_err
seek_walk:
    CALL file_walk
    CMPI r0, 0
    JEQ sys_err
    CMPI r0, 3                ; la cadena se termina antes: esta bien solo si
    JNE seek_set              ; la posicion pasa del final
    LW r5, [r10+D_SIZE]
    CMP r11, r5
    JLE sys_err
seek_set:
    SW r11, [r9+F_POS]
    SW r13, [r9+F_SECTOR]
    MOV r0, r11
    JMP sys_ret

; trunc: r1 = descriptor abierto para cambiar (modo 3), r2 = tamano nuevo, de
; 0 al que tiene -> ese tamano. Los sectores que sobran quedan libres y el
; cambio va al disco en una sola escritura de la tabla y el directorio. Ese
; modo es de uno solo, asi que no hay otro descriptor apuntando a lo que se va.
sys_trunc:
    MOV r12, r2
    CALL fd_slot
    CMPI r0, 0
    JEQ sys_err
    MOV r9, r0
    LW r4, [r9+F_MODE]
    CMPI r4, 2
    JNE sys_err
    LW r10, [r9+F_ENTRY]
    LW r5, [r10+D_SIZE]
    MOV r11, r12
    CMPI r11, 0
    JLT sys_err
    CMP r11, r5
    JGT sys_err
    CMPI r11, 0
    JNE trunc_keep
    LW r1, [r10+D_FIRST]
    LI r3, 0
    SW r3, [r10+D_FIRST]
    LI r13, 0
    JMP trunc_free
trunc_keep:
    MOV r1, r10               ; si la cadena da vueltas o termina mal (un disco
    LI r2, 0x100000           ; danado), soltar "lo que sigue" soltaria tambien
    CALL file_map             ; lo que queda: se la recorre entera antes
    CMPI r0, 3
    JNE sys_err
    MOV r1, r10               ; donde cae el ultimo byte que queda
    ADDI r2, r11, -1
    LI r5, 9
    SHR r2, r2, r5
    CALL file_map
    CMPI r0, 1
    JEQ trunc_cut
    CMPI r0, 2
    JNE sys_err
    LW r5, [r1]               ; cae en un hueco: el hueco se acorta y pasa a
    LI r6, 0xFFFF             ; ser el final, y lo que seguia se suelta
    AND r5, r5, r6
    ADDI r6, r2, 1
    LI r7, 16
    SHL r6, r6, r7
    SW r6, [r1]
    MOV r1, r5
    LI r13, 0
    JMP trunc_free
trunc_cut:
    MOV r13, r1               ; r13 = el ultimo sector que queda
    ADD r5, r13, r13
    ADD r5, r5, r5
    LI r6, fat_cache
    ADD r5, r5, r6
    LW r1, [r5]               ; lo que seguia se suelta, y este pasa a ser el ultimo
    LI r3, -1
    SW r3, [r5]
trunc_free:
    CALL fs_free_chain
    SW r11, [r10+D_SIZE]
    LW r4, [r9+F_POS]         ; una posicion que quedo mas alla pasa al final nuevo
    CMP r4, r11
    JLE trunc_flush
    SW r11, [r9+F_POS]
    SW r13, [r9+F_SECTOR]
trunc_flush:
    CALL date_stamp
    PUSH r11
    CALL fs_flush
    POP r0
    JMP sys_ret

; Cadenas y huecos. Los sectores de un archivo forman una cadena: D_FIRST
; dice el primero y la tabla, para cada sector, el que sigue (-1 en el
; ultimo). Un enlace lleva en los 16 bits de abajo el sector que sigue y,
; arriba, cuantos sectores vacios (un hueco) hay antes de llegar a el: 0 lo
; comun. Un hueco no ocupa lugar en el disco y se lee como ceros. Si abajo
; hay un 0, el archivo termina en ese hueco. Los huecos aparecen al escribir
; mas alla del final (SYS_SEEK) y se van llenando al escribir en ellos.

; file_map: r1 = entrada de directorio, r2 = numero de sector dentro del
; archivo (0 el primero) -> r0 dice que hay ahi:
;   1  un sector: r1 = cual
;   2  un hueco: r1 = direccion del enlace que lo tiene, r2 = cuantos
;      sectores del hueco quedan antes de este
;   3  nada, la cadena termina antes: r1 = direccion del enlace donde
;      termina, r2 = cuantos sectores vacios habria entre ese final y este
;   0  la cadena esta rota o da vueltas: un disco danado
; Usa r0 a r7.
file_map:
    ADDI r3, r1, D_FIRST      ; r3 = direccion del enlace que se esta mirando
    MOV r4, r2                ; r4 = sectores que faltan para llegar
    LI r7, fs_total           ; mas pasos que sectores tiene el disco, no
    LW r7, [r7]
    LW r5, [r3]
    CMPI r5, 0                ; un archivo sin sectores
    JEQ fm_end
fm_link:
    CMPI r5, -1
    JEQ fm_end
    CMPI r5, 0
    JLE fm_bad
    LI r6, 16
    SHR r6, r5, r6            ; r6 = sectores de hueco antes del que sigue
    LI r0, 0xFFFF
    AND r5, r5, r0            ; r5 = el sector que sigue (0: termina en hueco)
    CMP r4, r6
    JLT fm_hole
    CMPI r5, 0
    JEQ fm_end
    SUB r4, r4, r6
    MOV r1, r5
    CALL sector_ok
    CMPI r0, 0
    JEQ fm_bad
    CMPI r4, 0
    JEQ fm_data
    ADDI r4, r4, -1
    ADDI r7, r7, -1
    CMPI r7, 0
    JLT fm_bad
    ADD r3, r5, r5
    ADD r3, r3, r3
    LI r0, fat_cache
    ADD r3, r3, r0
    LW r5, [r3]
    JMP fm_link
fm_data:
    MOV r1, r5
    LI r0, 1
    RET
fm_hole:
    MOV r1, r3
    MOV r2, r4
    LI r0, 2
    RET
fm_end:
    MOV r1, r3
    MOV r2, r4
    LI r0, 3
    RET
fm_bad:
    LI r0, 0
    RET

; file_fill: pone un sector nuevo donde file_map dijo que no habia (r0 = 2 o
; 3, r1 y r2 como los dejo) -> r0 = el sector, o 0 si el disco esta lleno (y
; ahi no cambia nada). El hueco se parte: lo de antes queda delante del
; sector nuevo y lo de despues, detras. La tabla queda cambiada en memoria y
; fs_dirty avisa que hay que escribirla. Usa r0 a r7.
file_fill:
    PUSH r0
    PUSH r1
    PUSH r2
    CALL fs_alloc             ; en la tabla ya queda como ultimo (-1)
    POP r6                    ; r6 = sectores vacios que quedan delante
    POP r5                    ; r5 = direccion del enlace
    POP r7
    CMPI r0, 0
    JEQ file_fill_done
    CMPI r7, 3
    JEQ file_fill_link
    LW r1, [r5]               ; partir un hueco: lo que queda detras
    LI r2, 16
    SHR r3, r1, r2
    SUB r3, r3, r6
    ADDI r3, r3, -1
    SHL r3, r3, r2
    LI r2, 0xFFFF
    AND r1, r1, r2
    OR r3, r3, r1
    CMPI r3, 0                ; ni hueco ni sector despues: queda como ultimo
    JEQ file_fill_link
    ADD r4, r0, r0
    ADD r4, r4, r4
    LI r2, fat_cache
    ADD r4, r4, r2
    SW r3, [r4]
file_fill_link:
    LI r2, 16
    SHL r6, r6, r2
    OR r6, r6, r0
    SW r6, [r5]
    LI r2, fs_dirty
    LI r3, 1
    SW r3, [r2]
file_fill_done:
    RET

; file_walk: r10 = entrada de directorio, r11 = posicion -> r0 como file_map
; para el sector donde cae el byte anterior a esa posicion, y r13 = ese
; sector (lo que guarda F_SECTOR), o 0 si es un hueco, si la cadena no llega
; o si la posicion es 0 (ahi r0 = 1). Usa r0 a r7.
file_walk:
    LI r13, 0
    LI r0, 1
    CMPI r11, 0
    JEQ file_walk_done
    ADDI r2, r11, -1
    LI r5, 9
    SHR r2, r2, r5
    MOV r1, r10
    CALL file_map
    CMPI r0, 1
    JNE file_walk_done
    MOV r13, r1
file_walk_done:
    RET

; read: r1 = descriptor, r2 = bufer, r3 = bytes -> bytes leidos (0 = fin)
sys_read:
    CALL fd_slot
    CMPI r0, 0
    JEQ sys_err
    MOV r9, r0
    LW r4, [r9+F_MODE]
    CMPI r4, 1
    JEQ sys_err
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r11, r0               ; r11 = destino
    MOV r12, r3               ; r12 = bytes que faltan
    LW r10, [r9+F_ENTRY]
    LI r13, 0                 ; r13 = bytes leidos
read_sector:
    CMPI r12, 0
    JEQ read_done
    LW r4, [r9+F_POS]
    LW r5, [r10+D_SIZE]
    CMP r4, r5
    JGE read_done
    LI r5, SECTOR-1
    AND r6, r4, r5
    LW r1, [r9+F_SECTOR]
    CMPI r6, 0
    JEQ read_find
    CMPI r1, 0                ; en medio de un sector que ya se sabe cual es
    JNE read_load
    JMP read_map
read_find:
    CMPI r4, 0                ; empieza un sector: lo comun es que sea el que
    JEQ read_map              ; sigue al anterior en la tabla
    CMPI r1, 0
    JEQ read_map
    CALL fat_get
    MOV r1, r0
    CALL sector_ok
    CMPI r0, 0
    JNE read_set
read_map:
    MOV r1, r10               ; si no, se lo busca desde el principio
    LW r2, [r9+F_POS]
    LI r5, 9
    SHR r2, r2, r5
    CALL file_map
    CMPI r0, 1
    JEQ read_set
    CMPI r0, 2
    JNE sys_err               ; la cadena no llega: un disco danado
    LI r1, 0                  ; un hueco: ceros
    SW r1, [r9+F_SECTOR]
    LI r1, secbuf
    LI r2, SECTOR
    CALL memzero
    JMP read_copy
read_set:
    SW r1, [r9+F_SECTOR]
read_load:
    LW r1, [r9+F_SECTOR]
    CALL sector_ok
    CMPI r0, 0
    JEQ sys_err
    LW r1, [r9+F_SECTOR]
    LI r2, secbuf
    CALL disk_read
    CMPI r0, 0
    JNE sys_err
read_copy:
    LW r4, [r9+F_POS]
    LI r5, SECTOR-1
    AND r6, r4, r5
    LI r5, secbuf
    ADD r5, r5, r6
    LB r7, [r5]
    SB r7, [r11]
    ADDI r11, r11, 1
    ADDI r13, r13, 1
    ADDI r12, r12, -1
    ADDI r4, r4, 1
    SW r4, [r9+F_POS]
    CMPI r12, 0
    JEQ read_done
    LW r5, [r10+D_SIZE]
    CMP r4, r5
    JGE read_done
    LI r5, SECTOR-1
    AND r6, r4, r5
    CMPI r6, 0
    JNE read_copy
    JMP read_sector
read_done:
    MOV r0, r13
    JMP sys_ret

; write: r1 = descriptor, r2 = bufer, r3 = bytes -> bytes escritos.
; Si devuelve menos de lo pedido, el disco se lleno. Donde el archivo ya
; tiene datos (solo pasa al cambiarlo, modo 3) se escribe encima.
sys_write:
    CALL fd_slot
    CMPI r0, 0
    JEQ sys_err
    MOV r9, r0
    LW r4, [r9+F_MODE]
    CMPI r4, 0
    JEQ sys_err
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r11, r0               ; r11 = origen
    MOV r12, r3               ; r12 = bytes que faltan
    LW r10, [r9+F_ENTRY]
    LI r13, 0                 ; r13 = bytes escritos
    LW r4, [r9+F_POS]         ; si se va a escribir mas alla del final, lo que
    LW r5, [r10+D_SIZE]       ; sobraba del ultimo sector pasa a ser parte del
    CMP r4, r5                ; archivo: tiene que quedar en cero (despues de
    JLE write_sector          ; un SYS_TRUNC ahi hay bytes viejos)
    LI r6, SECTOR-1
    AND r6, r5, r6
    CMPI r6, 0
    JEQ write_sector
    MOV r1, r10
    ADDI r2, r5, -1
    LI r3, 9
    SHR r2, r2, r3
    CALL file_map
    CMPI r0, 1
    JNE write_sector
    PUSH r1
    LI r2, secbuf
    CALL disk_read
    POP r1
    CMPI r0, 0
    JNE write_done
    LW r5, [r10+D_SIZE]
    LI r6, SECTOR-1
    AND r6, r5, r6
    LI r5, secbuf
    ADD r5, r5, r6
    LI r7, 0
write_wipe:
    SB r7, [r5]
    ADDI r5, r5, 1
    ADDI r6, r6, 1
    CMPI r6, SECTOR
    JLT write_wipe
    LI r2, secbuf
    CALL disk_write
write_sector:
    CMPI r12, 0
    JEQ write_done
    LW r4, [r9+F_POS]
    LI r5, SECTOR-1
    AND r6, r4, r5
    LW r1, [r9+F_SECTOR]
    CMPI r6, 0
    JEQ write_find
    CMPI r1, 0                ; sigue un sector empezado antes
    JNE write_reload
    JMP write_map
write_find:
    CMPI r4, 0                ; empieza un sector: lo comun es que sea el que
    JEQ write_map             ; sigue al anterior, o uno nuevo al final
    CMPI r1, 0
    JEQ write_map
    CALL fat_get
    CMPI r0, -1
    JNE write_follow
    LW r5, [r10+D_SIZE]       ; el anterior es el ultimo: si ahi termina el
    CMP r4, r5                ; archivo, se agrega uno
    JLT write_done            ; (si no, la cadena se corta: un disco danado)
    LW r1, [r9+F_SECTOR]
    ADD r1, r1, r1
    ADD r1, r1, r1
    LI r2, fat_cache
    ADD r1, r1, r2
    LI r2, 0
    LI r0, 3
    JMP write_new
write_follow:
    MOV r1, r0
    CALL sector_ok
    CMPI r0, 0
    JNE write_have
write_map:
    MOV r1, r10               ; si no, se lo busca desde el principio
    LW r2, [r9+F_POS]
    LI r5, 9
    SHR r2, r2, r5
    CALL file_map
    CMPI r0, 0
    JEQ write_done            ; un disco danado
    CMPI r0, 1
    JEQ write_have
    CMPI r0, 2
    JEQ write_new             ; un hueco: se lo llena
    LW r4, [r9+F_POS]         ; la cadena termina antes: esta bien solo si se
    LW r5, [r10+D_SIZE]       ; escribe del final en adelante
    CMP r4, r5
    JLT write_done
write_new:
    CALL file_fill            ; un sector nuevo, en cero
    CMPI r0, 0
    JEQ write_done            ; disco lleno
    SW r0, [r9+F_SECTOR]
    LI r1, secbuf
    LI r2, SECTOR
    CALL memzero
    JMP write_copy
write_have:
    SW r1, [r9+F_SECTOR]
write_reload:
    LW r1, [r9+F_SECTOR]      ; sigue un sector empezado en otra llamada
    LI r2, secbuf
    CALL disk_read
    CMPI r0, 0
    JNE write_done
write_copy:
    LW r4, [r9+F_POS]
    LI r5, SECTOR-1
    AND r6, r4, r5
    LI r5, secbuf
    ADD r5, r5, r6
    LB r7, [r11]
    SB r7, [r5]
    ADDI r11, r11, 1
    ADDI r13, r13, 1
    ADDI r12, r12, -1
    ADDI r4, r4, 1
    SW r4, [r9+F_POS]
    CMPI r12, 0
    JEQ write_flush
    LI r5, SECTOR-1
    AND r6, r4, r5
    CMPI r6, 0
    JNE write_copy
write_flush:
    LW r1, [r9+F_SECTOR]
    LI r2, secbuf
    CALL disk_write
    JMP write_sector
write_done:
    LW r4, [r9+F_POS]         ; la tabla y el directorio solo cambian si crecio
    LW r5, [r10+D_SIZE]       ; o si se lleno un hueco
    LI r6, fs_dirty
    LW r7, [r6]
    CMP r4, r5
    JLE write_grown
    CMPI r13, 0               ; moverse mas alla del final sin escribir nada no
    JEQ write_grown           ; agranda el archivo
    SW r4, [r10+D_SIZE]
    LI r7, 1
write_grown:
    CMPI r7, 0
    JEQ write_same
    LI r7, 0
    SW r7, [r6]
    CALL date_stamp
    CALL fs_flush
    JMP write_out
write_same:
    CMPI r13, 0               ; si no crecio pero se escribio algo, lo unico que
    JEQ write_out             ; cambia en el disco es la fecha: va ese sector solo
    CALL date_stamp
    CMPI r0, 0
    JEQ write_out
    CALL date_flush
write_out:
    MOV r0, r13
    JMP sys_ret

; close: r1 = descriptor
sys_close:
    CALL fd_slot
    CMPI r0, 0
    JEQ sys_err
    LI r3, 0
    SW r3, [r0+F_USED]
    JMP sys_ok

; unlink: r1 = nombre. Falla si no existe o si alguien lo tiene abierto.
sys_unlink:
    CALL path_leaf_nf
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    MOV r10, r0
    CMPI r10, 0
    JEQ sys_err
    LB r3, [r10+D_KIND]
    CMPI r3, 1
    JNE unlink_file
    MOV r1, r10               ; una carpeta se borra solo si esta vacia
    CALL entry_id             ; y ningun proceso esta parado en ella
    MOV r11, r0
    LI r4, dir_cache
    LI r5, fs_entries
    LW r5, [r5]
unlink_empty:
    LB r6, [r4+D_USED]
    CMPI r6, 1
    JNE unlink_empty_next
    LB r6, [r4+D_PARENT]
    CMP r6, r11
    JEQ sys_err
unlink_empty_next:
    ADDI r4, r4, D_ENTRY
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE unlink_empty
    LI r4, proc_table
    LI r5, NPROC
unlink_cwd:
    LW r6, [r4+P_STATE]
    CMPI r6, ST_FREE
    JEQ unlink_cwd_next
    LW r6, [r4+P_CWD]
    CMP r6, r11
    JEQ sys_err
unlink_cwd_next:
    ADDI r4, r4, P_SIZE
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE unlink_cwd
unlink_file:
    MOV r1, r10               ; a un archivo de solo lectura no se le saca ningun
    CALL entry_locked         ; nombre (en una carpeta ese byte no cuenta)
    CMPI r0, 0
    JNE sys_err
unlink_go:
    MOV r1, r10               ; lo borra el dueno (o cualquiera si es compartido),
    CALL entry_may_remove     ; o el dueno de la carpeta donde esta
    CMPI r0, 0
    JEQ sys_err
    MOV r1, r10               ; ni a uno abierto, por el nombre que sea
    CALL entry_in_use
    CMPI r0, 0
    JNE sys_err
    MOV r1, r10
    CALL entry_release
    CALL fs_flush
    JMP sys_ok

; rmtree: r1 = ruta. Borra una carpeta con todo lo que tiene adentro, a
; cualquier profundidad; un archivo lo borra como unlink. Primero marca en
; rm_mark todas las entradas que cuelgan de la carpeta, despues mira que
; ninguna este abierta y que ningun proceso este parado ahi, y recien entonces
; borra: o se va todo o no se toca nada. La raiz no se puede nombrar (ni "/",
; ni "." ni ".." sirven como ultimo nombre de una ruta).
sys_rmtree:
    CALL path_leaf_nf
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    MOV r10, r0
    CMPI r10, 0
    JEQ sys_err
    LB r3, [r10+D_KIND]
    CMPI r3, 1
    JNE unlink_file
    MOV r1, r10               ; la carpeta la borra quien puede borrarla; lo de
    CALL entry_may_remove     ; adentro se va con ella si la carpeta es suya, y
    CMPI r0, 0                ; si no, solo si puede cambiar cada cosa
    JEQ sys_err
    MOV r1, r10
    LI r2, 2
    CALL entry_may
    LI r1, rm_mine
    SW r0, [r1]
    LI r1, rm_mark
    LI r2, DIR_MAX*SEC_ENTRIES
    CALL memzero
    MOV r1, r10
    CALL entry_id
    LI r9, rm_mark            ; rm_mark[numero de entrada] = 1 si se va
    ADD r2, r9, r0
    ADDI r2, r2, -1
    LI r3, 1
    SB r3, [r2]
rmtree_pass:                  ; se repite hasta que una pasada no marca nada
    LI r13, 0
    LI r11, dir_cache
    LI r12, 0
rmtree_scan:
    LB r6, [r11+D_USED]
    CMPI r6, 1
    JNE rmtree_scan_next
    ADD r4, r9, r12
    LB r6, [r4]
    CMPI r6, 0
    JNE rmtree_scan_next
    LB r6, [r11+D_PARENT]     ; en un disco danado puede haber cualquier numero
    CMPI r6, 1
    JLT rmtree_scan_next
    LI r5, fs_entries
    LW r5, [r5]
    CMP r6, r5
    JGT rmtree_scan_next
    ADD r5, r9, r6
    ADDI r5, r5, -1
    LB r6, [r5]
    CMPI r6, 0
    JEQ rmtree_scan_next
    LI r6, 1
    SB r6, [r4]
    LI r13, 1
rmtree_scan_next:
    ADDI r11, r11, D_ENTRY
    ADDI r12, r12, 1
    LI r5, fs_entries
    LW r5, [r5]
    CMP r12, r5
    JLT rmtree_scan
    CMPI r13, 0
    JNE rmtree_pass
    LI r11, dir_cache         ; nada de lo marcado puede estar abierto
    LI r12, 0
rmtree_busy:
    ADD r4, r9, r12
    LB r6, [r4]
    CMPI r6, 0
    JEQ rmtree_busy_next
    LI r1, rm_mine
    LW r1, [r1]
    CMPI r1, 0
    JNE rmtree_allowed
    CMP r11, r10
    JEQ rmtree_allowed
    MOV r1, r11
    LI r2, 1
    CALL entry_may
    CMPI r0, 0
    JEQ sys_err
rmtree_allowed:
    MOV r1, r11               ; ni ser (un nombre de) un archivo de solo lectura
    CALL entry_locked
    CMPI r0, 0
    JNE sys_err
    MOV r1, r11
    CALL entry_in_use
    CMPI r0, 0
    JNE sys_err
rmtree_busy_next:
    ADDI r11, r11, D_ENTRY
    ADDI r12, r12, 1
    LI r5, fs_entries
    LW r5, [r5]
    CMP r12, r5
    JLT rmtree_busy
    LI r4, proc_table         ; ni ser la carpeta actual de un proceso
    LI r5, NPROC
rmtree_cwd:
    LW r6, [r4+P_STATE]
    CMPI r6, ST_FREE
    JEQ rmtree_cwd_next
    LW r6, [r4+P_CWD]
    CMPI r6, 1
    JLT rmtree_cwd_next
    LI r3, fs_entries
    LW r3, [r3]
    CMP r6, r3
    JGT rmtree_cwd_next
    ADD r3, r9, r6
    ADDI r3, r3, -1
    LB r3, [r3]
    CMPI r3, 0
    JNE sys_err
rmtree_cwd_next:
    ADDI r4, r4, P_SIZE
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE rmtree_cwd
    LI r11, dir_cache
    LI r12, 0
rmtree_del:
    ADD r4, r9, r12
    LB r6, [r4]
    CMPI r6, 0
    JEQ rmtree_del_next
    MOV r1, r11               ; si el archivo tiene un nombre fuera de la carpeta,
    CALL entry_release        ; el contenido queda con ese
rmtree_del_next:
    ADDI r11, r11, D_ENTRY
    ADDI r12, r12, 1
    LI r5, fs_entries
    LW r5, [r5]
    CMP r12, r5
    JLT rmtree_del
    CALL fs_flush
    JMP sys_ok

; Usuarios y permisos. Cada proceso tiene un usuario (P_UID), un numero de 0
; a 7 que heredan los programas que lanza. El 0 es el sistema: puede todo y
; es el unico que cambia de usuario (SYS_SETUID) o le cambia el dueno a algo
; (SYS_CHOWN). Cada archivo y cada carpeta tiene un dueno, el que lo creo, y
; puede ser privado (los demas no lo leen, no lo lanzan ni entran) o
; compartido (los demas tambien lo cambian). Sin esas marcas los demas leen
; pero no cambian. Todo va en el byte D_LOCK, y para un nombre de mas vale lo
; del archivo. La marca de solo lectura es aparte y frena tambien al dueno y
; al sistema. El kernel solo sabe de numeros: los nombres de los usuarios
; estan en el archivo "usuarios" y los miran los programas.

; entry_may: r1 = entrada, r2 = 0 leerla, 1 cambiarla, 2 ser el dueno ->
; r0 = 1 si el usuario de la llamada en curso puede. Usa r0, r1, r2, r4 a r6.
entry_may:
    PUSH r10
    PUSH r2
    MOV r10, r1
    CALL entry_resolve
    POP r2
    LI r0, 1
    LI r4, cur_uid
    LW r4, [r4]
    CMPI r4, 0
    JEQ entry_may_ret
    LB r5, [r10+D_LOCK]
    LI r1, L_OWNER
    AND r6, r5, r1
    ADD r4, r4, r4
    CMP r6, r4
    JEQ entry_may_ret
    CMPI r2, 2
    JEQ entry_may_no
    LI r1, L_GROUP            ; si es del grupo del dueno, los que estan en ese
    AND r1, r5, r1            ; grupo lo leen y lo cambian (el grupo 0 es no
    CMPI r1, 0                ; tener grupo, y no coincide con nadie)
    JEQ entry_may_all
    LI r1, 1
    SHR r4, r4, r1
    SHR r6, r6, r1
    LI r1, grp_table
    ADD r4, r4, r1
    LB r4, [r4]
    ADD r6, r6, r1
    LB r6, [r6]
    CMPI r4, 0
    JEQ entry_may_all
    CMP r4, r6
    JEQ entry_may_ret
entry_may_all:
    LI r1, L_PRIV
    CMPI r2, 0
    JEQ entry_may_bit
    LI r1, L_SHARED
entry_may_bit:
    AND r6, r5, r1
    CMPI r2, 0
    JEQ entry_may_read
    CMPI r6, 0                ; cambiar: solo si es compartido
    JNE entry_may_ret
    JMP entry_may_no
entry_may_read:
    CMPI r6, 0                ; leer: salvo que sea privado
    JEQ entry_may_ret
entry_may_no:
    LI r0, 0
entry_may_ret:
    POP r10
    RET

; dir_entry: r1 = numero de entrada + 1 -> r1 = la entrada. Usa r0.
dir_entry:
    ADDI r1, r1, -1
    LI r0, 5
    SHL r1, r1, r0
    LI r0, dir_cache
    ADD r1, r1, r0
    RET

; dir_may: r1 = una carpeta (0 la raiz, o numero de entrada + 1) -> r0 = 1 si
; el usuario puede crear cosas en ella. En la raiz crea cualquiera.
dir_may:
    LI r0, 1
    CMPI r1, 0
    JEQ dir_may_ret
    CALL dir_entry
    LI r2, 1
    CALL entry_may
dir_may_ret:
    RET

; dir_reach: r1 = una carpeta (0 la raiz, o numero de entrada + 1) -> r0 = 1 si
; el usuario puede estar en ella: ni ella ni las que la contienen son
; privadas de otro. Usa r0 a r2 y r4 a r6.
dir_reach:
    PUSH r9
    PUSH r11
    MOV r9, r1
    LI r11, 4                 ; son 3 niveles: en un disco danado no da vueltas
dir_reach_loop:
    LI r0, 1
    CMPI r9, 0
    JEQ dir_reach_ret
    LI r0, 0
    CMPI r11, 0
    JEQ dir_reach_ret
    ADDI r11, r11, -1
    CMPI r9, 1
    JLT dir_reach_ret
    LI r4, fs_entries
    LW r4, [r4]
    CMP r9, r4
    JGT dir_reach_ret
    MOV r1, r9
    CALL dir_entry
    PUSH r1
    LI r2, 0
    CALL entry_may
    POP r1
    CMPI r0, 0
    JEQ dir_reach_ret
    LB r9, [r1+D_PARENT]
    JMP dir_reach_loop
dir_reach_ret:
    POP r11
    POP r9
    RET

; entry_may_remove: r1 = entrada -> r0 = 1 si el usuario puede sacarla de su
; carpeta (borrarla o cambiarle el nombre): si puede cambiarla, o si la
; carpeta donde esta es suya.
entry_may_remove:
    PUSH r1
    LI r2, 1
    CALL entry_may
    POP r1
    CMPI r0, 1
    JEQ entry_may_remove_ret
    LB r1, [r1+D_PARENT]
    CMPI r1, 1                ; en un disco danado puede haber cualquier numero
    JLT entry_may_remove_ret
    LI r4, fs_entries
    LW r4, [r4]
    CMP r1, r4
    JGT entry_may_remove_ret
    CALL dir_entry
    LI r2, 2
    CALL entry_may
entry_may_remove_ret:
    RET

; Enlaces por ruta. Una entrada de tipo 3 cuyo contenido (un sector) es una
; ruta: el destino. Quien pasa por ese nombre sigue por el destino, que
; puede ser un archivo, una carpeta o nada (un enlace roto). Un destino sin
; barra adelante se busca desde la carpeta donde esta el enlace. Se siguen
; hasta LINK_HOPS por llamada, asi un enlace que da vueltas no cuelga nada.
.equ LINK_HOPS, 8

; name_copy: copia los 24 bytes de un nombre de r1 a r2. Usa r4 y r5.
name_copy:
    LI r4, 24
name_copy_loop:
    LB r5, [r1]
    SB r5, [r2]
    ADDI r1, r1, 1
    ADDI r2, r2, 1
    ADDI r4, r4, -1
    CMPI r4, 0
    JNE name_copy_loop
    RET

; link_load: r1 = entrada de un enlace por ruta -> r0 = largo del destino, que
; queda en lnkbuf terminado en 0; o -1 si la entrada no sirve. Usa r0 a r7.
link_load:
    PUSH r9
    PUSH r10
    MOV r9, r1
    LW r10, [r9+D_SIZE]
    CMPI r10, 1
    JLT link_load_bad
    CMPI r10, PATH_MAX-1
    JGT link_load_bad
    LW r1, [r9+D_FIRST]
    CALL sector_ok
    CMPI r0, 0
    JEQ link_load_bad
    LW r1, [r9+D_FIRST]
    LI r2, lnkbuf
    CALL disk_read
    CMPI r0, 0
    JNE link_load_bad
    LI r4, lnkbuf
    MOV r5, r10
link_load_scan:               ; un 0 antes del final: no es un destino
    LB r6, [r4]
    CMPI r6, 0
    JEQ link_load_bad
    ADDI r4, r4, 1
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE link_load_scan
    LI r6, 0
    SB r6, [r4]
    MOV r0, r10
    JMP link_load_ret
link_load_bad:
    LI r0, -1
link_load_ret:
    POP r10
    POP r9
    RET

; link_splice: r1 = entrada de un enlace por ruta, r2 = lo que falta de la
; ruta (puede estar dentro de pathbuf; vacio si el enlace era lo ultimo) ->
; pathbuf = destino + "/" + lo que falta, y r0 = 0; o -1 si no entra en
; PATH_MAX, el enlace no sirve o ya se siguieron demasiados. Usa r0 a r7.
link_splice:
    PUSH r9
    PUSH r10
    PUSH r11
    MOV r9, r1
    LI r4, pw_hops
    LW r5, [r4]
    ADDI r5, r5, 1
    SW r5, [r4]
    CMPI r5, LINK_HOPS
    JGT link_splice_bad
    LI r4, pathtmp            ; lo que falta se aparta: pathbuf se va a pisar
    LI r10, 0
link_splice_rest:
    LB r5, [r2]
    SB r5, [r4]
    CMPI r5, 0
    JEQ link_splice_load
    ADDI r2, r2, 1
    ADDI r4, r4, 1
    ADDI r10, r10, 1
    CMPI r10, PATH_MAX
    JLT link_splice_rest
    JMP link_splice_bad
link_splice_load:
    MOV r1, r9
    CALL link_load
    CMPI r0, 0
    JLT link_splice_bad
    MOV r11, r0               ; r11 = largo del destino, r10 = largo de lo que falta
    ADD r4, r11, r10
    CMPI r10, 0
    JEQ link_splice_fits
    ADDI r4, r4, 1
link_splice_fits:
    CMPI r4, PATH_MAX-1
    JGT link_splice_bad
    LI r4, pathbuf
    LI r5, lnkbuf
link_splice_head:
    LB r6, [r5]
    CMPI r6, 0
    JEQ link_splice_tail
    SB r6, [r4]
    ADDI r4, r4, 1
    ADDI r5, r5, 1
    JMP link_splice_head
link_splice_tail:
    CMPI r10, 0
    JEQ link_splice_end
    LI r6, '/'
    SB r6, [r4]
    ADDI r4, r4, 1
    LI r5, pathtmp
link_splice_copy:
    LB r6, [r5]
    CMPI r6, 0
    JEQ link_splice_end
    SB r6, [r4]
    ADDI r4, r4, 1
    ADDI r5, r5, 1
    JMP link_splice_copy
link_splice_end:
    LI r6, 0
    SB r6, [r4]
    LI r0, 0
    JMP link_splice_ret
link_splice_bad:
    LI r0, -1
link_splice_ret:
    POP r11
    POP r10
    POP r9
    RET

; symlink: r1 = el destino (un texto: no hace falta que exista), r2 = ruta del
; enlace nuevo
sys_symlink:
    LI r4, sym_src            ; el destino se copia al final: recorrer la ruta del
    SW r1, [r4]               ; nombre puede pasar por otro enlace y usar lnkbuf
    MOV r1, r2
    CALL path_leaf_nf
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    CMPI r0, 0
    JNE sys_err               ; ya hay algo con ese nombre
    LI r1, lk_parent
    LW r1, [r1]
    CALL dir_may
    CMPI r0, 0
    JEQ sys_err
    LI r10, dir_cache
    LI r5, fs_entries
    LW r5, [r5]
symlink_find:
    LB r6, [r10+D_USED]
    CMPI r6, 1
    JNE symlink_room
    ADDI r10, r10, D_ENTRY
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE symlink_find
    JMP sys_err               ; directorio lleno
symlink_room:
    LI r4, sym_slot
    SW r10, [r4]
    LI r1, lnkbuf
    LI r2, SECTOR
    CALL memzero
    LI r1, sym_src
    LW r1, [r1]
    LI r2, lnkbuf
    LI r3, PATH_MAX
    CALL copy_user_str
    CMPI r0, 0
    JNE sys_err
    LI r4, lnkbuf
    LI r12, 0                 ; r12 = largo del destino
symlink_len:
    LB r5, [r4]
    CMPI r5, 0
    JEQ symlink_sized
    ADDI r4, r4, 1
    ADDI r12, r12, 1
    JMP symlink_len
symlink_sized:
    CMPI r12, 0
    JEQ sys_err
    LI r4, sym_slot
    LW r10, [r4]
    CALL fs_alloc
    CMPI r0, 0
    JEQ sys_err               ; disco lleno
    MOV r11, r0
    MOV r1, r11
    LI r2, lnkbuf
    CALL disk_write
    CMPI r0, 0
    JEQ symlink_new
    MOV r1, r11
    CALL fs_free_chain
    JMP sys_err
symlink_new:
    MOV r1, r10
    LI r2, D_ENTRY
    CALL memzero
    LI r1, namebuf
    MOV r2, r10
    LI r3, NAME_MAX-1
    CALL strncpy
    LI r3, 1
    SB r3, [r10+D_USED]
    LI r3, 3
    SB r3, [r10+D_KIND]
    LI r4, cur_uid
    LW r4, [r4]
    ADD r4, r4, r4
    SB r4, [r10+D_LOCK]
    LI r3, lk_parent
    LW r3, [r3]
    SB r3, [r10+D_PARENT]
    SW r12, [r10+D_SIZE]
    SW r11, [r10+D_FIRST]
    CALL date_stamp
    CALL fs_flush
    JMP sys_ok

; readlink: r1 = ruta de un enlace por ruta, r2 = bufer de PATH_MAX bytes ->
; deja el destino terminado en 0 y devuelve su largo; -1 si no es un enlace
sys_readlink:
    MOV r9, r2
    CALL path_leaf_nf
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    MOV r10, r0
    CMPI r10, 0
    JEQ sys_err
    LB r3, [r10+D_KIND]
    CMPI r3, 3
    JNE sys_err
    MOV r2, r9
    LI r3, PATH_MAX
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r9, r0
    MOV r1, r10
    CALL link_load
    CMPI r0, 0
    JLT sys_err
    LI r4, lnkbuf
readlink_copy:
    LB r5, [r4]
    SB r5, [r9]
    ADDI r4, r4, 1
    ADDI r9, r9, 1
    CMPI r5, 0
    JNE readlink_copy
    JMP sys_ret

; getuid: devuelve el usuario del proceso
sys_getuid:
    LW r0, [r8+P_UID]
    JMP sys_ret

; setuid: r1 = usuario. Solo el sistema, y no hay vuelta: el proceso y los
; que lance quedan con ese usuario.
sys_setuid:
    LW r4, [r8+P_UID]
    CMPI r4, 0
    JNE sys_err
    CMPI r1, 0
    JLT sys_err
    CMPI r1, NUSER
    JGE sys_err
    SW r1, [r8+P_UID]
    JMP sys_ok

; perm_find: r1 = ruta -> r10 = el archivo o la carpeta (si es un nombre de
; mas, el archivo), o salta a sys_err. Para las tres que siguen.
perm_find:
    CALL path_leaf
    CMPI r0, 0
    JNE sys_err_pop
    LI r1, namebuf
    CALL fs_lookup
    MOV r10, r0
    CMPI r10, 0
    JEQ sys_err_pop
    CALL entry_resolve
    CMPI r0, 0
    JNE sys_err_pop
    RET
sys_err_pop:
    POP r0                    ; la direccion de vuelta de perm_find
    JMP sys_err

; chown: r1 = ruta, r2 = usuario. Solo el sistema.
sys_chown:
    MOV r12, r2
    LW r4, [r8+P_UID]
    CMPI r4, 0
    JNE sys_err
    CMPI r12, 0
    JLT sys_err
    CMPI r12, NUSER
    JGE sys_err
    CALL perm_find
    LB r3, [r10+D_LOCK]
    LI r4, 0xB1               ; (y deja de estar prestado)
    AND r3, r3, r4
    ADD r12, r12, r12
    OR r3, r3, r12
    SB r3, [r10+D_LOCK]
    CALL fs_flush
    JMP sys_ok

; chmod: r1 = ruta, r2 = 0 comun, 1 privado, 2 compartido, o -1 para
; preguntar -> como quedo. Lo cambia el dueno, o el sistema.
sys_chmod:
    MOV r12, r2
    CMPI r12, -1
    JLT sys_err
    CMPI r12, 3
    JGT sys_err
    CALL perm_find
    CMPI r12, -1
    JEQ chmod_get
    MOV r1, r10
    LI r2, 2
    CALL entry_may
    CMPI r0, 0
    JEQ sys_err
    LB r3, [r10+D_LOCK]
    LI r4, 0x4F               ; comun, privado y compartido sacan la marca de grupo
    AND r3, r3, r4
    LI r4, 4
    SHL r4, r12, r4           ; 1 -> 16 (privado), 2 -> 32 (compartido)
    CMPI r12, 3
    JNE chmod_put
    LI r4, L_GROUP+L_PRIV     ; 3 -> del grupo: privado para los demas
chmod_put:
    OR r3, r3, r4
    SB r3, [r10+D_LOCK]
    PUSH r10
    CALL fs_flush
    POP r10
chmod_get:
    LB r3, [r10+D_LOCK]
    LI r0, 3
    LI r4, L_GROUP
    AND r4, r3, r4
    CMPI r4, 0
    JNE sys_ret
    LI r4, 4
    SHR r0, r3, r4
    LI r4, 3
    AND r0, r0, r4
    JMP sys_ret

; group: r1 = usuario (1 a 7), r2 = grupo (0 ninguno, 1 a 7), o -1 para
; preguntar -> el grupo de ese usuario. Solo el sistema lo cambia. Queda en
; el superbloque: se lee el sector, se cambia ese byte y se escribe de vuelta.
sys_group:
    MOV r9, r1
    MOV r12, r2
    CMPI r9, 0
    JLT sys_err
    CMPI r9, NUSER
    JGE sys_err
    CMPI r12, -1
    JEQ group_get
    LW r4, [r8+P_UID]
    CMPI r4, 0
    JNE sys_err
    CMPI r9, 0
    JEQ sys_err
    CMPI r12, 0
    JLT sys_err
    CMPI r12, 7
    JGT sys_err
    LI r1, 0
    LI r2, secbuf
    CALL disk_read
    CMPI r0, 0
    JNE sys_err
    LI r2, secbuf
    LW r3, [r2]
    LI r4, FS_MAGIC
    CMP r3, r4
    JNE sys_err
    ADD r2, r2, r9
    SB r12, [r2+16]
    LI r1, 0
    LI r2, secbuf
    CALL disk_write
    CMPI r0, 0
    JNE sys_err
    LI r4, grp_table
    ADD r4, r4, r9
    SB r12, [r4]
group_get:
    LI r4, grp_table
    ADD r4, r4, r9
    LB r0, [r4]
    JMP sys_ret

; owner: r1 = ruta -> el dueno, mas 8 si es privado o 16 si es compartido
sys_owner:
    CALL perm_find
    LB r0, [r10+D_LOCK]
    LI r4, 1
    SHR r0, r0, r4
    LI r4, 127
    AND r0, r0, r4
    JMP sys_ret

; caller: el usuario del proceso que lanzo a este
sys_caller:
    LW r0, [r8+P_CALLER]
    JMP sys_ret

; lend: r1 = ruta de un archivo, r2 = 1 lo presta, 0 deja de prestarlo, -1
; pregunta -> como quedo. Solo el sistema lo cambia.
sys_lend:
    MOV r12, r2
    CMPI r12, -1
    JLT sys_err
    CMPI r12, 1
    JGT sys_err
    CALL perm_find
    LB r3, [r10+D_KIND]
    CMPI r3, 0
    JNE sys_err
    CMPI r12, -1
    JEQ lend_get
    LW r4, [r8+P_UID]
    CMPI r4, 0
    JNE sys_err
    LB r3, [r10+D_LOCK]
    LI r4, 0xBF
    AND r3, r3, r4
    LI r4, 6
    SHL r12, r12, r4
    OR r3, r3, r12
    SB r3, [r10+D_LOCK]
    PUSH r10
    CALL fs_flush
    POP r10
lend_get:
    LB r0, [r10+D_LOCK]
    LI r4, 6
    SHR r0, r0, r4
    LI r4, 1
    AND r0, r0, r4
    JMP sys_ret

; Nombres. Un archivo puede tener mas de un nombre (SYS_LINK). Una sola
; entrada es la duena: tiene el tamano, el primer sector, la marca y la
; fecha. Cada nombre mas es una entrada de tipo 2 que en D_SIZE lleva el
; numero de la duena (+ 1), con D_FIRST en 0. Cual es la duena no se nota
; desde afuera: al borrarla, otro nombre hereda todo (entry_release).

; entry_resolve: r10 = entrada -> si es otro nombre de un archivo, r10 pasa a
; ser la del archivo. r0 = 0, o -1 si el enlace esta roto (apunta afuera del
; directorio, a una entrada libre o a algo que no es un archivo: un disco
; danado); ahi r10 no cambia. Usa r0, r4 y r5.
entry_resolve:
    LI r0, 0
    LB r4, [r10+D_KIND]
    CMPI r4, 2
    JNE entry_resolve_ret
    LI r0, -1
    LW r4, [r10+D_SIZE]
    CMPI r4, 1
    JLT entry_resolve_ret
    LI r5, fs_entries
    LW r5, [r5]
    CMP r4, r5
    JGT entry_resolve_ret
    ADDI r4, r4, -1
    LI r5, D_ENTRY
    MUL r4, r4, r5
    LI r5, dir_cache
    ADD r4, r4, r5
    LB r5, [r4+D_USED]
    CMPI r5, 1
    JNE entry_resolve_ret
    LB r5, [r4+D_KIND]
    CMPI r5, 0
    JNE entry_resolve_ret
    MOV r10, r4
    LI r0, 0
entry_resolve_ret:
    RET

; entry_locked: r1 = entrada -> r0 = 1 si es un archivo de solo lectura, o un
; nombre de uno. Usa r0, r4 y r5.
entry_locked:
    PUSH r10
    MOV r10, r1
    CALL entry_resolve
    LI r0, 0
    LB r4, [r10+D_KIND]
    CMPI r4, 0
    JNE entry_locked_ret
    LB r4, [r10+D_LOCK]
    LI r5, L_LOCK
    AND r4, r4, r5
    CMPI r4, 0
    JEQ entry_locked_ret
    LI r0, 1
entry_locked_ret:
    POP r10
    RET

; entry_in_use: r1 = entrada -> r0 = 1 si el archivo que nombra esta abierto.
; Usa r0, r1, r4 a r6.
entry_in_use:
    PUSH r10
    MOV r10, r1
    CALL entry_resolve
    MOV r1, r10
    CALL entry_open
    POP r10
    RET

; entry_release: r1 = entrada que se va (ya se miro que se puede). Una
; carpeta o un nombre de mas solo dejan libre la entrada. Un archivo con
; otros nombres le pasa el contenido, la marca y la fecha al primero de
; ellos, y los demas pasan a nombrar a ese. Si no tiene otro, sus sectores
; vuelven al disco. No escribe en el disco. Usa r0 a r7.
entry_release:
    PUSH r9
    PUSH r10
    PUSH r11
    MOV r9, r1
    LB r4, [r9+D_KIND]
    CMPI r4, 1
    JEQ release_clear
    CMPI r4, 2
    JEQ release_clear
    MOV r1, r9
    CALL entry_id
    MOV r11, r0               ; r11 = el numero del que se va
    LI r10, 0                 ; r10 = el nombre que hereda, r7 = su numero
    LI r7, 0
    LI r4, dir_cache
    LI r5, fs_entries
    LW r5, [r5]
release_scan:
    LB r6, [r4+D_USED]
    CMPI r6, 1
    JNE release_next
    LB r6, [r4+D_KIND]
    CMPI r6, 2
    JNE release_next
    LW r6, [r4+D_SIZE]
    CMP r6, r11
    JNE release_next
    CMPI r10, 0
    JNE release_repoint
    MOV r10, r4
    LI r7, dir_cache
    SUB r7, r4, r7
    LI r6, 5
    SHR r7, r7, r6
    ADDI r7, r7, 1
    JMP release_next
release_repoint:
    SW r7, [r4+D_SIZE]
release_next:
    ADDI r4, r4, D_ENTRY
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE release_scan
    CMPI r10, 0
    JEQ release_free
    LW r6, [r9+D_SIZE]
    SW r6, [r10+D_SIZE]
    LW r6, [r9+D_FIRST]
    SW r6, [r10+D_FIRST]
    LB r6, [r9+D_LOCK]
    SB r6, [r10+D_LOCK]
    LI r6, 0
    SB r6, [r10+D_KIND]
    CALL date_slot            ; y la fecha, si el disco las guarda
    CMPI r4, 0
    JEQ release_clear
    MOV r7, r4
    MOV r10, r9
    CALL date_slot
    LW r6, [r4]
    SW r6, [r7]
    JMP release_clear
release_free:
    LW r1, [r9+D_FIRST]
    CALL fs_free_chain
release_clear:
    MOV r1, r9
    CALL date_clear
    MOV r1, r9
    LI r2, D_ENTRY
    CALL memzero
    POP r11
    POP r10
    POP r9
    RET

; link: r1 = ruta de un archivo, r2 = ruta nueva -> el archivo pasa a tener
; tambien ese nombre. No sirve para carpetas.
sys_link:
    MOV r9, r2
    CALL path_leaf
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    MOV r10, r0
    CMPI r10, 0
    JEQ sys_err
    CALL entry_resolve        ; un nombre de un nombre es un nombre del archivo
    CMPI r0, 0
    JNE sys_err
    LB r3, [r10+D_KIND]
    CMPI r3, 0
    JNE sys_err
    MOV r1, r10               ; otro nombre deja escribirlo desde otro lado: solo
    LI r2, 1                  ; para quien ya puede cambiarlo
    CALL entry_may
    CMPI r0, 0
    JEQ sys_err
    MOV r11, r10              ; r11 = el archivo
    MOV r1, r9
    CALL path_leaf_nf            ; namebuf = nombre nuevo, lk_parent = su carpeta
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    CMPI r0, 0
    JNE sys_err               ; ya hay algo con ese nombre
    LI r1, lk_parent
    LW r1, [r1]
    CALL dir_may
    CMPI r0, 0
    JEQ sys_err
    LI r10, dir_cache
    LI r5, fs_entries
    LW r5, [r5]
link_find:
    LB r6, [r10+D_USED]
    CMPI r6, 1
    JNE link_new
    ADDI r10, r10, D_ENTRY
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE link_find
    JMP sys_err               ; directorio lleno
link_new:
    MOV r1, r10
    LI r2, D_ENTRY
    CALL memzero
    LI r1, namebuf
    MOV r2, r10
    LI r3, NAME_MAX-1
    CALL strncpy
    LI r3, 1
    SB r3, [r10+D_USED]
    LI r3, 2
    SB r3, [r10+D_KIND]
    LI r3, lk_parent
    LW r3, [r3]
    SB r3, [r10+D_PARENT]
    MOV r1, r11
    CALL entry_id
    SW r0, [r10+D_SIZE]
    MOV r1, r10
    CALL date_clear
    CALL fs_flush
    JMP sys_ok

; nlink: r1 = ruta -> cuantos nombres tiene ese archivo (1 para una carpeta)
sys_nlink:
    CALL path_leaf
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    MOV r10, r0
    CMPI r10, 0
    JEQ sys_err
    CALL entry_resolve
    LI r9, 1
    LB r3, [r10+D_KIND]
    CMPI r3, 0
    JNE nlink_done
    MOV r1, r10
    CALL entry_id
    MOV r11, r0
    LI r4, dir_cache
    LI r5, fs_entries
    LW r5, [r5]
nlink_scan:
    LB r6, [r4+D_USED]
    CMPI r6, 1
    JNE nlink_next
    LB r6, [r4+D_KIND]
    CMPI r6, 2
    JNE nlink_next
    LW r6, [r4+D_SIZE]
    CMP r6, r11
    JNE nlink_next
    ADDI r9, r9, 1
nlink_next:
    ADDI r4, r4, D_ENTRY
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE nlink_scan
nlink_done:
    MOV r0, r9
    JMP sys_ret

; Fechas. Un disco de formato 3 guarda, despues del directorio, un sector con
; una palabra por entrada: los segundos desde 1970 (hora local) de la ultima
; vez que cambio, o 0 si no se sabe. En memoria ese sector queda en date_cache,
; pegado a dir_cache, y fs_flush lo escribe junto con la tabla y el
; directorio. En un disco anterior fs_dates es 0 y nada de esto hace algo.

; date_slot: r10 = entrada de directorio -> r4 = donde esta su fecha, o 0 si
; el disco no guarda fechas. Usa r4 y r5.
date_slot:
    LI r4, fs_dates
    LW r4, [r4]
    CMPI r4, 0
    JEQ date_slot_ret
    LI r4, dir_cache
    SUB r4, r10, r4           ; 32 bytes por entrada, 4 por fecha
    LI r5, 3
    SHR r4, r4, r5
    LI r5, date_cache
    ADD r4, r4, r5
date_slot_ret:
    RET

; date_stamp: r10 = entrada -> le anota la fecha de ahora (0 si la maquina no
; tiene calendario). r0 = 1 si cambio. No escribe en el disco. Usa r0, r4 a r6.
date_stamp:
    LI r0, 0
    CALL date_slot
    CMPI r4, 0
    JEQ date_stamp_ret
    LI r5, DATE
    LW r5, [r5]
    CMPI r5, 0
    JGE date_stamp_have
    LI r5, 0
date_stamp_have:
    LW r6, [r4]
    CMP r5, r6
    JEQ date_stamp_ret
    SW r5, [r4]
    LI r0, 1
date_stamp_ret:
    RET

; date_clear: r1 = entrada que se borra -> su fecha queda en 0. Conserva r1.
; Usa r4 y r5.
date_clear:
    LI r4, fs_dates
    LW r4, [r4]
    CMPI r4, 0
    JEQ date_clear_ret
    LI r4, dir_cache
    SUB r4, r1, r4
    LI r5, 3
    SHR r4, r4, r5
    LI r5, date_cache
    ADD r4, r4, r5
    LI r5, 0
    SW r5, [r4]
date_clear_ret:
    RET

; date_flush: escribe solo el sector de fechas (el ultimo antes de los datos).
date_flush:
    LI r1, fs_data
    LW r1, [r1]
    ADDI r1, r1, -1
    LI r2, date_cache
    JMP disk_write

; now: devuelve la fecha y la hora de la maquina, o 0 si no tiene calendario
sys_now:
    LI r0, DATE
    LW r0, [r0]
    CMPI r0, 0
    JGE sys_ret
    JMP sys_ok

; fdate: r1 = ruta -> la fecha de ese archivo o carpeta, 0 si no tiene, -1 si
; no existe
sys_fdate:
    CALL path_leaf
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    CMPI r0, 0
    JEQ sys_err
    MOV r10, r0
    CALL entry_resolve        ; la fecha es del archivo
    CALL date_slot
    CMPI r4, 0
    JEQ sys_ok
    LW r0, [r4]
    CMPI r0, 0
    JGE sys_ret
    JMP sys_ok                ; una fecha negativa es un disco danado: sin fecha

; datestr: r1 = fecha (mayor que 0), r2 = bufer de 17 bytes -> deja
; "AAAA-MM-DD HH:MM" y un 0. Los dias se pasan a ano, mes y dia contando
; desde el 1 de marzo del ano 0: asi el dia que sobra en los bisiestos queda
; al final y no hay que tratarlo aparte.
sys_datestr:
    MOV r9, r1
    CMPI r9, 0
    JLE sys_err
    LI r3, 17
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r10, r0               ; r10 = donde va el texto
    LI r4, 86400
    DIV r11, r9, r4           ; r11 = dias desde 1970
    MOD r12, r9, r4           ; r12 = segundos de ese dia
    LI r4, 719468
    ADD r11, r11, r4          ; dias desde el 1 de marzo del ano 0
    LI r4, 146097             ; dias de 400 anos
    DIV r13, r11, r4
    MOD r11, r11, r4          ; r11 = dia dentro de esos 400 anos
    LI r4, 1460
    DIV r5, r11, r4
    SUB r6, r11, r5
    LI r4, 36524
    DIV r5, r11, r4
    ADD r6, r6, r5
    LI r4, 146096
    DIV r5, r11, r4
    SUB r6, r6, r5
    LI r4, 365
    DIV r6, r6, r4            ; r6 = ano dentro de los 400
    LI r4, 400
    MUL r13, r13, r4
    ADD r13, r13, r6          ; r13 = ano (que empieza en marzo)
    LI r4, 365
    MUL r5, r6, r4
    LI r4, 4
    DIV r7, r6, r4
    ADD r5, r5, r7
    LI r4, 100
    DIV r7, r6, r4
    SUB r5, r5, r7
    SUB r11, r11, r5          ; r11 = dia del ano, desde el 1 de marzo
    LI r4, 5
    MUL r5, r11, r4
    ADDI r5, r5, 2
    LI r4, 153
    DIV r5, r5, r4            ; r5 = mes, con marzo = 0
    MUL r6, r5, r4
    ADDI r6, r6, 2
    LI r4, 5
    DIV r6, r6, r4
    SUB r11, r11, r6
    ADDI r11, r11, 1          ; r11 = dia del mes
    CMPI r5, 10
    JLT datestr_month
    ADDI r5, r5, -12
    ADDI r13, r13, 1          ; enero y febrero son del ano siguiente
datestr_month:
    ADDI r5, r5, 3            ; r5 = mes de 1 a 12
    LI r4, 100
    DIV r1, r13, r4
    CALL datestr_two
    LI r4, 100
    MOD r1, r13, r4
    CALL datestr_two
    LI r2, '-'
    SB r2, [r10]
    ADDI r10, r10, 1
    MOV r1, r5
    CALL datestr_two
    LI r2, '-'
    SB r2, [r10]
    ADDI r10, r10, 1
    MOV r1, r11
    CALL datestr_two
    LI r2, ' '
    SB r2, [r10]
    ADDI r10, r10, 1
    LI r4, 3600
    DIV r1, r12, r4
    MOD r12, r12, r4
    CALL datestr_two
    LI r2, ':'
    SB r2, [r10]
    ADDI r10, r10, 1
    LI r4, 60
    DIV r1, r12, r4
    CALL datestr_two
    LI r2, 0
    SB r2, [r10]
    JMP sys_ok

; datestr_two: r1 = de 0 a 99 -> sus dos cifras en [r10], y avanza r10.
; Usa r2 y r3.
datestr_two:
    LI r3, 10
    DIV r2, r1, r3
    ADDI r2, r2, 48
    SB r2, [r10]
    MOD r2, r1, r3
    ADDI r2, r2, 48
    SB r2, [r10+1]
    ADDI r10, r10, 2
    RET

; rename: r1 = nombre actual, r2 = nombre nuevo. Si ya existe un archivo con
; el nombre nuevo, lo reemplaza. El cambio entero va al disco en una sola
; escritura de la tabla y el directorio: asi un programa puede armar un
; archivo aparte y ponerlo en lugar del anterior sin un momento intermedio.
; Ninguno de los dos puede estar abierto.
sys_rename:
    MOV r9, r2
    CALL path_leaf_nf
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    MOV r10, r0               ; r10 = el archivo que cambia de nombre
    CMPI r10, 0
    JEQ sys_err
    MOV r1, r10               ; sacarle el nombre viejo es como borrarlo
    CALL entry_may_remove
    CMPI r0, 0
    JEQ sys_err
    MOV r1, r10               ; un archivo de solo lectura se queda con sus nombres
    CALL entry_locked
    CMPI r0, 0
    JNE sys_err
    MOV r1, r10
    CALL entry_in_use
    CMPI r0, 0
    JNE sys_err
    MOV r1, r9
    CALL path_leaf_nf            ; namebuf = nombre nuevo, lk_parent = su carpeta
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    MOV r11, r0               ; r11 = el que ya tiene ese nombre, o 0
    CMP r11, r10
    JEQ sys_ok
    CMPI r11, 0
    JEQ rename_other
    PUSH r10                  ; dos nombres del mismo archivo: no hay nada que
    CALL entry_resolve        ; reemplazar, y quedan los dos
    MOV r12, r10
    MOV r10, r11
    CALL entry_resolve
    MOV r13, r10
    POP r10
    CMP r12, r13
    JEQ sys_ok
rename_other:
    CMPI r11, 0               ; un nombre nuevo en una carpeta: hay que poder
    JNE rename_kind           ; cambiarla (lo que se reemplaza se mira abajo)
    LI r1, lk_parent
    LW r1, [r1]
    CALL dir_may
    CMPI r0, 0
    JEQ sys_err
rename_kind:
    LB r3, [r10+D_KIND]       ; una carpeta solo cambia de nombre: no se muda
    CMPI r3, 1                ; a otra ni reemplaza nada
    JNE rename_file
    CMPI r11, 0
    JNE sys_err
    LB r3, [r10+D_PARENT]
    LI r4, lk_parent
    LW r4, [r4]
    CMP r3, r4
    JNE sys_err
rename_file:
    CMPI r11, 0
    JEQ rename_set
    LB r3, [r11+D_KIND]       ; y nada reemplaza a una carpeta
    CMPI r3, 1
    JEQ sys_err
    MOV r1, r11               ; ni a lo que uno no puede borrar
    CALL entry_may_remove
    CMPI r0, 0
    JEQ sys_err
    MOV r1, r11               ; ni a (un nombre de) un archivo de solo lectura
    CALL entry_locked
    CMPI r0, 0
    JNE sys_err
    MOV r1, r11
    CALL entry_in_use
    CMPI r0, 0
    JNE sys_err
    LB r3, [r10+D_KIND]       ; el archivo que entra queda con el dueno y el
    CMPI r3, 0                ; permiso del que reemplaza: asi guardar armando uno
    JNE rename_drop           ; aparte y renombrandolo no vuelve comun uno privado
    LB r3, [r11+D_KIND]       ; (de un enlace por ruta no se hereda nada)
    CMPI r3, 3
    JEQ rename_drop
    PUSH r10
    MOV r10, r11
    CALL entry_resolve
    LB r12, [r10+D_LOCK]
    POP r10
    LI r4, 0xBE               ; (el dueno, el permiso y si es del grupo)
    AND r12, r12, r4
    LB r3, [r10+D_LOCK]
    LI r4, L_LOCK
    AND r3, r3, r4
    OR r3, r3, r12
    SB r3, [r10+D_LOCK]
rename_drop:
    MOV r1, r11
    CALL entry_release
rename_set:
    MOV r1, r10
    LI r2, NAME_MAX
    CALL memzero
    LI r1, namebuf
    MOV r2, r10
    LI r3, NAME_MAX-1
    CALL strncpy
    LI r4, lk_parent
    LW r4, [r4]
    SB r4, [r10+D_PARENT]
    CALL fs_flush
    JMP sys_ok

; protect: r1 = nombre de un archivo, r2 = 1 lo deja de solo lectura, 0 le
; saca la marca, -1 solo pregunta -> como quedo (1 o 0). La marca es un byte
; de la entrada de directorio, que antes sobraba: un disco anterior lo tiene
; en 0. No se marca un archivo que alguien esta escribiendo, porque seguiria
; cambiando con la marca puesta.
sys_protect:
    MOV r12, r2
    CALL path_leaf
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    MOV r10, r0
    CMPI r10, 0
    JEQ sys_err
    CALL entry_resolve        ; la marca es del archivo, se lo nombre como sea
    CMPI r0, 0
    JNE sys_err
    LB r3, [r10+D_KIND]
    CMPI r3, 0
    JNE sys_err
    CMPI r12, -1
    JEQ protect_get
    CMPI r12, 0
    JLT sys_err
    CMPI r12, 1
    JGT sys_err
    LB r3, [r10+D_LOCK]
    LI r4, L_LOCK
    AND r3, r3, r4
    CMP r3, r12
    JEQ protect_get
    MOV r1, r10               ; la marca la cambia quien puede cambiar el archivo
    LI r2, 1
    CALL entry_may
    CMPI r0, 0
    JEQ sys_err
    CMPI r12, 1
    JNE protect_set
    MOV r1, r10
    CALL entry_writer
    CMPI r0, 0
    JNE sys_err
protect_set:
    LB r3, [r10+D_LOCK]       ; el dueno y las otras marcas quedan
    LI r4, 0xFE
    AND r3, r3, r4
    OR r3, r3, r12
    SB r3, [r10+D_LOCK]
    PUSH r10
    CALL fs_flush
    POP r10
protect_get:
    LB r0, [r10+D_LOCK]
    LI r4, L_LOCK
    AND r0, r0, r4
    JMP sys_ret

; mkdir: r1 = ruta de la carpeta nueva
sys_mkdir:
    CALL path_leaf_nf
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    CMPI r0, 0
    JNE sys_err               ; ya hay algo con ese nombre
    LI r4, lk_parent          ; cuenta las carpetas de arriba
    LW r1, [r4]
    LI r9, 0
mkdir_depth:
    CMPI r1, 0
    JEQ mkdir_slot
    ADDI r9, r9, 1
    CMPI r9, DEPTH_MAX
    JGE sys_err
    CALL entry_parent
    MOV r1, r0
    JMP mkdir_depth
mkdir_slot:
    LI r10, dir_cache
    LI r5, fs_entries
    LW r5, [r5]
mkdir_find:
    LB r6, [r10+D_USED]
    CMPI r6, 1
    JNE mkdir_new
    ADDI r10, r10, D_ENTRY
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE mkdir_find
    JMP sys_err               ; directorio lleno
mkdir_new:
    LI r1, lk_parent          ; para crear hay que poder cambiar la carpeta
    LW r1, [r1]
    CALL dir_may
    CMPI r0, 0
    JEQ sys_err
    MOV r1, r10
    LI r2, D_ENTRY
    CALL memzero
    LI r1, namebuf
    MOV r2, r10
    LI r3, NAME_MAX-1
    CALL strncpy
    LI r3, 1
    SB r3, [r10+D_USED]
    SB r3, [r10+D_KIND]
    LI r4, cur_uid            ; el que la crea es el dueno
    LW r4, [r4]
    ADD r4, r4, r4
    SB r4, [r10+D_LOCK]
    LI r3, lk_parent
    LW r3, [r3]
    SB r3, [r10+D_PARENT]
    CALL date_stamp
    CALL fs_flush
    JMP sys_ok

; chdir: r1 = ruta de una carpeta, que pasa a ser la actual del proceso
sys_chdir:
    LI r2, pathbuf
    LI r3, PATH_MAX
    CALL copy_user_str
    CMPI r0, 0
    JNE sys_err
    LI r2, 0
    CALL path_walk
    CMPI r0, 0
    JLT sys_err
    MOV r9, r0
    CMPI r9, 0                ; a una carpeta privada de otro no se entra
    JEQ chdir_set
    MOV r1, r9
    CALL dir_entry
    LI r2, 0
    CALL entry_may
    CMPI r0, 0
    JEQ sys_err
chdir_set:
    SW r9, [r8+P_CWD]
    JMP sys_ok

; getcwd: r1 = bufer de PATH_MAX bytes, donde queda la ruta de la carpeta
; actual ("/" en la raiz). Se arma de atras para adelante en pathbuf.
sys_getcwd:
    MOV r2, r1
    LI r3, PATH_MAX
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r9, r0                ; r9 = destino
    LI r10, pathbuf+PATH_MAX-1
    LI r3, 0
    SB r3, [r10]
    LW r11, [r8+P_CWD]
    LI r12, DEPTH_MAX         ; mas carpetas que estas no entran en pathbuf
    CMPI r11, 0
    JNE getcwd_up
    ADDI r10, r10, -1
    LI r3, '/'
    SB r3, [r10]
    JMP getcwd_out
getcwd_up:
    CMPI r11, 0
    JEQ getcwd_out
    CMPI r12, 0               ; un disco danado no lo deja dando vueltas
    JEQ sys_err
    ADDI r12, r12, -1
    ADDI r4, r11, -1
    LI r5, D_ENTRY
    MUL r4, r4, r5
    LI r5, dir_cache
    ADD r4, r4, r5            ; r4 = su entrada
    LI r5, 0                  ; r5 = largo del nombre
getcwd_len:
    ADD r6, r4, r5
    LB r6, [r6]
    CMPI r6, 0
    JEQ getcwd_copy
    ADDI r5, r5, 1
    CMPI r5, NAME_MAX-1
    JLT getcwd_len
getcwd_copy:
    CMPI r5, 0
    JEQ getcwd_slash
    ADDI r5, r5, -1
    ADD r6, r4, r5
    LB r6, [r6]
    ADDI r10, r10, -1
    SB r6, [r10]
    JMP getcwd_copy
getcwd_slash:
    ADDI r10, r10, -1
    LI r3, '/'
    SB r3, [r10]
    LB r11, [r4+D_PARENT]
    JMP getcwd_up
getcwd_out:
    LB r3, [r10]
    SB r3, [r9]
    ADDI r10, r10, 1
    ADDI r9, r9, 1
    CMPI r3, 0
    JNE getcwd_out
    JMP sys_ok

; readdir: r1 = indice, r2 = bufer de 24 bytes (nombre[20] y tamano).
; Devuelve 1 si la entrada es un archivo de la carpeta actual, 2 si es una
; carpeta de la carpeta actual, 3 si esta en uso en otra carpeta (no dice
; nada de ella), 0 si esta vacia y -1 si no hay mas.
sys_readdir:
    LW r1, [r8+P_CWD]         ; no se lista una carpeta en la que no se puede estar
    CALL dir_reach
    CMPI r0, 0
    JEQ sys_err
    LW r1, [r8+P_REGS+4]
    LW r2, [r8+P_REGS+8]
    LI r3, fs_entries
    LW r3, [r3]
    CMP r1, r3
    JGEU sys_err
    MOV r9, r1
    LI r3, 24
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    LI r4, D_ENTRY
    MUL r4, r9, r4
    LI r5, dir_cache
    ADD r4, r4, r5
    LB r5, [r4+D_USED]
    CMPI r5, 1
    JNE sys_ok
    LB r5, [r4+D_PARENT]      ; solo se ve lo de la carpeta actual
    LW r6, [r8+P_CWD]
    CMP r5, r6
    JEQ readdir_here
    LI r0, 3
    JMP sys_ret
readdir_here:
    MOV r7, r4
    LI r5, 24
readdir_copy:
    LB r6, [r4]
    SB r6, [r0]
    ADDI r4, r4, 1
    ADDI r0, r0, 1
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE readdir_copy
    LB r5, [r7+D_KIND]        ; 1 un archivo, 2 una carpeta, 4 un enlace por ruta
    CMPI r5, 2
    JEQ readdir_link
    ADDI r0, r5, 1
    JMP sys_ret
readdir_link:
    MOV r9, r0                ; otro nombre de un archivo se ve como un archivo,
    MOV r10, r7               ; con el tamano del archivo (0 si el enlace esta roto)
    CALL entry_resolve
    LI r6, 0
    CMPI r0, 0
    JNE readdir_link_size
    LW r6, [r10+D_SIZE]
readdir_link_size:
    ADDI r9, r9, -4
    LI r5, 8
    SB r6, [r9]
    SHR r6, r6, r5
    SB r6, [r9+1]
    SHR r6, r6, r5
    SB r6, [r9+2]
    SHR r6, r6, r5
    SB r6, [r9+3]
    LI r0, 1
    JMP sys_ret

; diskfree: devuelve la cantidad de sectores libres
sys_diskfree:
    LI r0, 0
    LI r1, fs_data
    LW r1, [r1]
    LI r2, fs_total
    LW r2, [r2]
    ADD r3, r1, r1
    ADD r3, r3, r3
    LI r4, fat_cache
    ADD r3, r3, r4
diskfree_loop:
    CMP r1, r2
    JGE sys_ret
    LW r4, [r3]
    CMPI r4, 0
    JNE diskfree_next
    ADDI r0, r0, 1
diskfree_next:
    ADDI r1, r1, 1
    ADDI r3, r3, 4
    JMP diskfree_loop

; ------------------------------------------------------------
; Pantalla y raton
;
; Un solo proceso a la vez es dueno de la pantalla. Las rutinas de dibujo
; escriben con los permisos del kernel, asi que el recorte contra la
; superficie no es un adorno: es lo que impide que un programa pise memoria
; ajena pasando coordenadas absurdas.
; ------------------------------------------------------------

; sys_gfx: r1 = 1 pide la pantalla (la limpia y la enciende), 0 la devuelve.
sys_gfx:
    LI r4, gfx_owner
    LW r5, [r4]
    CMPI r1, 0
    JEQ gfx_off
    CMPI r1, 1
    JNE sys_err
    CMPI r5, 0
    JEQ gfx_claim
    CMP r5, r8
    JNE sys_err               ; la tiene otro proceso
gfx_claim:
    SW r8, [r4]
    LI r9, screen_surface
    LI r1, 0
    LI r2, 0
    LI r3, SCREEN_W
    LI r4, SCREEN_H
    LI r5, 0
    CALL draw_rect
    LI r1, VIDEO_ADDR
    LI r2, FB_ADDR
    SW r2, [r1]
    LI r1, VIDEO_MODE
    LI r2, 1
    SW r2, [r1]
    JMP sys_ok
gfx_off:
    CMP r5, r8
    JNE sys_err
    CALL gfx_release
    JMP sys_ok

; gfx_release: apaga la pantalla y la deja sin dueno. Usa r1 y r2.
gfx_release:
    LI r1, gfx_owner
    LI r2, 0
    SW r2, [r1]
    LI r1, VIDEO_MODE
    SW r2, [r1]
    LI r1, VIDEO_SYNC         ; y deja de retener el cuadro
    SW r2, [r1]
    RET

; sys_rect: r1 -> x, y, ancho, alto, color.
sys_rect:
    LI r4, gfx_owner
    LW r4, [r4]
    CMP r4, r8
    JNE sys_err
    MOV r2, r1
    LI r3, 20
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r6, r0
    LW r1, [r6]
    LW r2, [r6+4]
    LW r3, [r6+8]
    LW r4, [r6+12]
    LW r5, [r6+16]
    LI r9, screen_surface
    CALL draw_rect
    JMP sys_ok

; sys_text: r1 -> x, y, color, texto.
sys_text:
    LI r4, gfx_owner
    LW r4, [r4]
    CMP r4, r8
    JNE sys_err
    MOV r2, r1
    LI r3, 16
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r6, r0
    LW r10, [r6]              ; r10 = x
    LW r11, [r6+4]            ; r11 = y
    LW r12, [r6+8]            ; r12 = color
    LW r1, [r6+12]
    LI r2, textbuf
    LI r3, TEXT_MAX
    CALL copy_user_str
    CMPI r0, 0
    JNE sys_err
    LI r9, screen_surface
; text_draw: escribe textbuf en la superficie r9, en (r10, r11), color r12.
; Termina la llamada al sistema con exito.
text_draw:
    ; Con coordenadas absurdas no hay nada que mostrar, y asi las sumas
    ; de mas abajo no pueden desbordar.
    LI r0, COORD_MAX
    CMP r10, r0
    JGT sys_ok
    CMP r11, r0
    JGT sys_ok
    LI r0, -COORD_MAX
    CMP r10, r0
    JLT sys_ok
    CMP r11, r0
    JLT sys_ok
    LI r13, textbuf
sys_text_loop:
    LB r1, [r13]
    CMPI r1, 0
    JEQ sys_ok
    CALL draw_char
    ADDI r10, r10, 6
    ADDI r13, r13, 1
    JMP sys_text_loop

; sys_mouse: r1 -> lugar para x, y, botones.
sys_mouse:
    MOV r2, r1
    LI r3, 12
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    LI r1, MOUSE_X
    LW r2, [r1]
    SW r2, [r0]
    LI r1, MOUSE_Y
    LW r2, [r1]
    SW r2, [r0+4]
    LI r1, MOUSE_BTN
    LW r2, [r1]
    SW r2, [r0+8]
    JMP sys_ok

; draw_rect: pinta un rectangulo en la superficie r9.
; r1 = x, r2 = y, r3 = ancho, r4 = alto, r5 = color. Usa r0 a r7.
draw_rect:
    LI r0, COORD_MAX
    CMP r3, r0
    JLE dr_w_ok
    MOV r3, r0
dr_w_ok:
    CMP r4, r0
    JLE dr_h_ok
    MOV r4, r0
dr_h_ok:
    CMPI r3, 0
    JLE dr_done
    CMPI r4, 0
    JLE dr_done
    CMP r1, r0
    JGT dr_done
    CMP r2, r0
    JGT dr_done
    LI r0, -COORD_MAX
    CMP r1, r0
    JLT dr_done
    CMP r2, r0
    JLT dr_done
    ADD r3, r1, r3            ; r3 = x final (sin incluir)
    ADD r4, r2, r4            ; r4 = y final (sin incluir)
    CMPI r1, 0
    JGE dr_x0
    LI r1, 0
dr_x0:
    CMPI r2, 0
    JGE dr_y0
    LI r2, 0
dr_y0:
    LW r0, [r9+S_W]
    CMP r3, r0
    JLE dr_x1
    MOV r3, r0
dr_x1:
    LW r0, [r9+S_H]
    CMP r4, r0
    JLE dr_y1
    MOV r4, r0
dr_y1:
    CMP r1, r3
    JGE dr_done
    CMP r2, r4
    JGE dr_done
    LW r0, [r9+S_STRIDE]
    MUL r6, r2, r0
    LW r7, [r9+S_BASE]
    ADD r6, r6, r7
    ADD r6, r6, r1            ; r6 = primer pixel de la fila
    SUB r3, r3, r1            ; r3 = pixeles por fila
    LI r7, 0xFF               ; el color repetido en los 4 bytes, para
    AND r5, r5, r7            ; pintar de a 4 pixeles
    LI r7, 0x01010101
    MUL r5, r5, r7
dr_row:
    MOV r7, r6
    MOV r1, r3
dr_px16:                      ; de a 16 pixeles mientras se pueda
    CMPI r1, 16
    JLT dr_px4
    SW r5, [r7]
    SW r5, [r7+4]
    SW r5, [r7+8]
    SW r5, [r7+12]
    ADDI r7, r7, 16
    ADDI r1, r1, -16
    JMP dr_px16
dr_px4:
    CMPI r1, 4
    JLT dr_px_rest
    SW r5, [r7]
    ADDI r7, r7, 4
    ADDI r1, r1, -4
    JMP dr_px4
dr_px_rest:
    CMPI r1, 0
    JEQ dr_row_end
dr_px:
    SB r5, [r7]
    ADDI r7, r7, 1
    ADDI r1, r1, -1
    CMPI r1, 0
    JNE dr_px
dr_row_end:
    ADD r6, r6, r0
    ADDI r2, r2, 1
    CMP r2, r4
    JLT dr_row
dr_done:
    RET

; draw_char: dibuja el caracter r1 en la superficie r9, con la esquina de
; arriba a la izquierda en (r10, r11) y el color r12. El fondo no se toca.
; Usa r0 a r6.
draw_char:
    ADDI r1, r1, -32
    CMPI r1, 0
    JLT dc_done
    CMPI r1, 94
    JGT dc_done
    LI r0, 7
    MUL r1, r1, r0
    LI r0, font_data
    ADD r1, r1, r0            ; r1 = filas del dibujo
    LI r2, 0                  ; r2 = fila
dc_row:
    LB r3, [r1]
    LI r4, 0                  ; r4 = columna
dc_col:
    LI r0, 16
    AND r0, r3, r0
    CMPI r0, 0
    JEQ dc_next
    ADD r5, r10, r4
    ADD r6, r11, r2
    LW r0, [r9+S_W]           ; comparar sin signo descarta tambien los negativos
    CMP r5, r0
    JGEU dc_next
    LW r0, [r9+S_H]
    CMP r6, r0
    JGEU dc_next
    LW r0, [r9+S_STRIDE]
    MUL r6, r6, r0
    ADD r6, r6, r5
    LW r0, [r9+S_BASE]
    ADD r6, r6, r0
    SB r12, [r6]
dc_next:
    LI r0, 1
    SHL r3, r3, r0
    ADDI r4, r4, 1
    CMPI r4, 5
    JLT dc_col
    ADDI r1, r1, 1
    ADDI r2, r2, 1
    CMPI r2, 7
    JLT dc_row
dc_done:
    RET

; ------------------------------------------------------------
; Ventanas
;
; Un programa dibuja en la superficie de su ventana y el kernel arma la
; pantalla: fondo, marcos, titulos y el contenido de cada una, de abajo
; hacia arriba. El raton lo atiende el kernel en cada tic: trae la ventana
; al frente, la arrastra por el titulo, la cierra con su boton, y los
; clics en el contenido quedan como eventos para el programa.
; Mientras hay ventanas, la pantalla no se le presta entera a nadie.
; ------------------------------------------------------------

; win_get: r1 = numero de ventana -> r10 = la ventana, o 0 si no existe o
; no es del proceso que llama. Usa r0.
win_get:
    LI r10, 0
    CMPI r1, NWIN
    JGEU wg_done
    LI r0, W_SIZE
    MUL r0, r1, r0
    LI r10, win_table
    ADD r10, r10, r0
    LW r0, [r10+W_USED]
    CMPI r0, 0
    JEQ wg_bad
    LW r0, [r10+W_OWNER]
    CMP r0, r8
    JEQ wg_done
wg_bad:
    LI r10, 0
wg_done:
    RET

; sys_wopen: r1 -> ancho, alto, titulo. Devuelve el numero de ventana.
sys_wopen:
    LI r4, gfx_owner
    LW r4, [r4]
    CMPI r4, 0
    JEQ wo_mode_ok
    CMPI r4, WM_OWNER
    JNE sys_err               ; un programa tiene la pantalla entera
wo_mode_ok:
    MOV r2, r1
    LI r3, 12
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r6, r0
    LW r11, [r6]              ; r11 = ancho
    LW r12, [r6+4]            ; r12 = alto
    CMPI r11, WIN_MIN_W
    JLT sys_err
    CMPI r11, WIN_MAX_W
    JGT sys_err
    CMPI r12, WIN_MIN_H
    JLT sys_err
    CMPI r12, WIN_MAX_H
    JGT sys_err
    LW r1, [r6+8]
    LI r2, textbuf
    LI r3, NAME_MAX
    CALL copy_user_str
    CMPI r0, 0
    JNE sys_err
    LI r10, win_table         ; busca una entrada libre
    LI r13, 0
wo_find:
    LW r0, [r10+W_USED]
    CMPI r0, 0
    JEQ wo_slot
    ADDI r10, r10, W_SIZE
    ADDI r13, r13, 1
    CMPI r13, NWIN
    JLT wo_find
    JMP sys_err
wo_slot:
    MUL r1, r11, r12
    CALL kmalloc
    CMPI r0, 0
    JEQ sys_err
    PUSH r0
    MOV r1, r10
    LI r2, W_SIZE
    CALL memzero
    POP r0
    SW r0, [r10+W_BASE]
    SW r11, [r10+W_W]
    SW r12, [r10+W_H]
    SW r11, [r10+W_STRIDE]
    LI r0, 1
    SW r0, [r10+W_USED]
    SW r8, [r10+W_OWNER]
    LI r0, 34                 ; cada ventana nueva aparece corrida de la anterior
    MUL r0, r13, r0
    ADDI r0, r0, 8
    SW r0, [r10+W_X]
    LI r0, 22
    MUL r0, r13, r0
    ADDI r0, r0, 16
    SW r0, [r10+W_Y]
    LI r1, textbuf
    ADDI r2, r10, W_TITLE
    LI r3, NAME_MAX-1
    CALL strncpy
    ADDI r9, r10, W_SURF      ; el contenido arranca en gris claro
    LI r1, 0
    LI r2, 0
    MOV r3, r11
    MOV r4, r12
    LI r5, 7
    CALL draw_rect
    LI r1, zcount             ; queda arriba de todas
    LW r2, [r1]
    LI r3, 4
    MUL r3, r2, r3
    LI r4, zorder
    ADD r3, r3, r4
    SW r10, [r3]
    ADDI r2, r2, 1
    SW r2, [r1]
    LI r1, gfx_owner
    LI r2, WM_OWNER
    SW r2, [r1]
    PUSH r13
    CALL wm_compose
    LI r1, wm_wait
    LI r2, WM_PERIOD
    SW r2, [r1]
    LI r1, VIDEO_ADDR
    LI r2, FB_ADDR
    SW r2, [r1]
    LI r1, VIDEO_MODE
    LI r2, 1
    SW r2, [r1]
    POP r0
    JMP sys_ret

; sys_wclose: r1 = ventana.
sys_wclose:
    CALL win_get
    CMPI r10, 0
    JEQ sys_err
    CALL wm_close
    CALL wake_all             ; por si la terminal esperaba el teclado
    JMP sys_ok

; sys_wrect: r1 -> ventana, x, y, ancho, alto, color.
sys_wrect:
    MOV r2, r1
    LI r3, 24
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r6, r0
    LW r1, [r6]
    CALL win_get
    CMPI r10, 0
    JEQ sys_err
    LW r1, [r6+4]
    LW r2, [r6+8]
    LW r3, [r6+12]
    LW r4, [r6+16]
    LW r5, [r6+20]
    ADDI r9, r10, W_SURF
    CALL draw_rect
    LI r0, 1
    SW r0, [r10+W_DIRTY]
    JMP sys_ok

; sys_wtext: r1 -> ventana, x, y, color, texto.
sys_wtext:
    MOV r2, r1
    LI r3, 20
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r6, r0
    LW r1, [r6]
    CALL win_get
    CMPI r10, 0
    JEQ sys_err
    ADDI r9, r10, W_SURF
    LW r10, [r6+4]
    LW r11, [r6+8]
    LW r12, [r6+12]
    LW r1, [r6+16]
    LI r2, textbuf
    LI r3, TEXT_MAX
    CALL copy_user_str
    CMPI r0, 0
    JNE sys_err
    LI r0, 1
    SW r0, [r9+W_DIRTY-W_SURF]
    JMP text_draw

; sys_wbutton: r1 -> ventana, x, y, ancho, alto, texto, numero.
; Dibuja el boton y lo anota: un clic adentro llega como EV_BUTTON.
sys_wbutton:
    MOV r2, r1
    LI r3, 28
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r6, r0
    LW r1, [r6]
    CALL win_get
    CMPI r10, 0
    JEQ sys_err
    ADDI r9, r10, W_SURF
    LW r13, [r10+W_NBTN]
    CMPI r13, NBTN
    JGE sys_err
    LW r1, [r6+4]
    LW r2, [r6+8]
    LW r3, [r6+12]
    LW r4, [r6+16]
    CMPI r1, 0                ; tiene que entrar entero en la ventana
    JLT sys_err
    CMPI r2, 0
    JLT sys_err
    CMPI r3, 8
    JLT sys_err
    CMPI r4, 9
    JLT sys_err
    LW r0, [r10+W_W]
    SUB r0, r0, r3
    CMP r1, r0
    JGT sys_err
    LW r0, [r10+W_H]
    SUB r0, r0, r4
    CMP r2, r0
    JGT sys_err
    LI r0, 20
    MUL r13, r13, r0
    ADD r13, r13, r10
    ADDI r13, r13, W_BTNS     ; r13 = donde se anota el boton
    SW r1, [r13]
    SW r2, [r13+4]
    SW r3, [r13+8]
    SW r4, [r13+12]
    LW r0, [r6+24]
    SW r0, [r13+16]
    LW r1, [r6+20]
    LI r2, textbuf
    LI r3, TEXT_MAX
    CALL copy_user_str
    CMPI r0, 0
    JNE sys_err
    LW r0, [r9+W_NBTN-W_SURF]
    ADDI r0, r0, 1
    SW r0, [r9+W_NBTN-W_SURF]
    LI r0, 1
    SW r0, [r9+W_DIRTY-W_SURF]
    LW r1, [r13]              ; borde negro y cara blanca
    LW r2, [r13+4]
    LW r3, [r13+8]
    LW r4, [r13+12]
    LI r5, 0
    CALL draw_rect
    LW r1, [r13]
    ADDI r1, r1, 1
    LW r2, [r13+4]
    ADDI r2, r2, 1
    LW r3, [r13+8]
    ADDI r3, r3, -2
    LW r4, [r13+12]
    ADDI r4, r4, -2
    LI r5, 15
    CALL draw_rect
    LW r3, [r13+8]            ; el texto se corta al ancho del boton
    ADDI r3, r3, -2
    LI r0, 6
    DIV r3, r3, r0
    LI r1, textbuf
    LI r2, 0
bt_len:
    LB r0, [r1]
    CMPI r0, 0
    JEQ bt_len_done
    CMP r2, r3
    JGE bt_cut
    ADDI r1, r1, 1
    ADDI r2, r2, 1
    JMP bt_len
bt_cut:
    LI r0, 0
    SB r0, [r1]
bt_len_done:
    LI r0, 6                  ; y va centrado
    MUL r2, r2, r0
    ADDI r2, r2, -1
    LW r10, [r13+8]
    SUB r10, r10, r2
    LI r0, 2
    DIV r10, r10, r0
    LW r0, [r13]
    ADD r10, r10, r0
    LW r11, [r13+12]
    ADDI r11, r11, -7
    LI r0, 2
    DIV r11, r11, r0
    LW r0, [r13+4]
    ADD r11, r11, r0
    LI r12, 0
    JMP text_draw

; sys_wevent: r1 = ventana, r2 -> lugar para 3 numeros (tipo, a, b),
; r3 = 1 para esperar hasta que haya un evento. Devuelve el tipo, 0 si no
; hay ninguno, o -1 si la ventana ya no existe.
sys_wevent:
    MOV r11, r3
    CALL win_get
    CMPI r10, 0
    JEQ sys_err
    LI r3, 12
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    LW r1, [r10+W_NEV]
    CMPI r1, 0
    JNE we_pop
    CMPI r11, 0
    JEQ sys_ok
    JMP block_retry
we_pop:
    LW r5, [r10+W_EVQ]
    SW r5, [r0]
    LW r2, [r10+W_EVQ+4]
    SW r2, [r0+4]
    LW r2, [r10+W_EVQ+8]
    SW r2, [r0+8]
    ADDI r1, r1, -1
    SW r1, [r10+W_NEV]
    LI r2, 3                  ; corre los que quedan un lugar
    MUL r1, r1, r2
    ADDI r3, r10, W_EVQ
we_shift:
    CMPI r1, 0
    JEQ we_done
    LW r2, [r3+12]
    SW r2, [r3]
    ADDI r3, r3, 4
    ADDI r1, r1, -1
    JMP we_shift
we_done:
    MOV r0, r5
    JMP sys_ret

; sys_wkeys: r1 = ventana, r2 = 1 para pedir el teclado, 0 para dejarlo.
; Con el teclado pedido, las teclas llegan como EV_KEY mientras la ventana
; lo tenga: lo recibe al pedirlo y con cada clic en ella, y lo pierde con un
; clic afuera o con Esc.
sys_wkeys:
    MOV r11, r2
    CALL win_get
    CMPI r10, 0
    JEQ sys_err
    CMPI r11, 0
    JEQ sk_off
    LI r0, 1
    SW r0, [r10+W_KEYS]
    LI r1, wm_focus
    SW r10, [r1]
    JMP sk_redraw
sk_off:
    LI r0, 0
    SW r0, [r10+W_KEYS]
    LI r1, wm_focus
    LW r2, [r1]
    CMP r2, r10
    JNE sk_redraw
    SW r0, [r1]
    CALL wake_all
sk_redraw:
    LI r1, wm_full
    LI r0, 1
    SW r0, [r1]
    JMP sys_ok

; wm_keys: pasa las teclas pendientes a la ventana que tiene el teclado,
; mientras le quede lugar para eventos; las demas esperan en el dispositivo.
; Usa r0 a r6 y r10.
wm_keys:
    LI r1, wm_focus
    LW r10, [r1]
    CMPI r10, 0
    JEQ wk_done
    LW r0, [r10+W_NEV]
    CMPI r0, NEVENT
    JGE wk_done
    LI r1, KBD_PEEK
    LW r2, [r1]
    CMPI r2, -1
    JEQ wk_done
    CMPI r2, 3
    JEQ wk_done               ; Ctrl+C es de la shell
    LI r1, KBD_DATA
    LW r2, [r1]
    CMPI r2, KEY_ESC
    JEQ wm_unfocus
    LI r1, EV_KEY
    LI r3, 0
    CALL wm_post
    JMP wm_keys
wk_done:
    RET

; wm_unfocus: el teclado vuelve a la terminal. Usa r1, r2 y r4 a r6.
wm_unfocus:
    LI r1, wm_focus
    LW r2, [r1]
    CMPI r2, 0
    JEQ uf_done
    LI r2, 0
    SW r2, [r1]
    LI r1, wm_full
    LI r2, 1
    SW r2, [r1]
    CALL wake_all
uf_done:
    RET

; wm_post: agrega un evento a la ventana r10 (r1 = tipo, r2 = a, r3 = b) y
; despierta a quien lo este esperando. Si la cola esta llena, se pierde.
; Usa r0 y r4 a r6.
wm_post:
    LW r0, [r10+W_NEV]
    CMPI r0, NEVENT
    JGE po_done
    LI r4, 12
    MUL r4, r0, r4
    ADD r4, r4, r10
    SW r1, [r4+W_EVQ]
    SW r2, [r4+W_EVQ+4]
    SW r3, [r4+W_EVQ+8]
    ADDI r0, r0, 1
    SW r0, [r10+W_NEV]
    CALL wake_all
po_done:
    RET

; wm_close: cierra la ventana r10 y devuelve su memoria. Si era la ultima,
; apaga la pantalla. Usa r0 a r6.
wm_close:
    LW r1, [r10+W_BASE]
    CALL kfree
    LI r0, 0
    SW r0, [r10+W_USED]
    SW r0, [r10+W_OWNER]
    LI r1, zorder             ; la saca del orden
    LI r2, zcount
    LW r3, [r2]
    LI r4, 0
    MOV r5, r1
wc_loop:
    CMP r4, r3
    JGE wc_end
    LW r6, [r1]
    ADDI r1, r1, 4
    ADDI r4, r4, 1
    CMP r6, r10
    JEQ wc_loop
    SW r6, [r5]
    ADDI r5, r5, 4
    JMP wc_loop
wc_end:
    ADDI r3, r3, -1
    SW r3, [r2]
    LI r1, wm_drag            ; si la estaban arrastrando, ya no
    LW r4, [r1]
    CMP r4, r10
    JNE wc_nodrag
    SW r0, [r1]
wc_nodrag:
    LI r1, wm_focus           ; y si tenia el teclado, vuelve a la terminal
    LW r4, [r1]
    CMP r4, r10
    JNE wc_nofocus
    SW r0, [r1]
wc_nofocus:
    LI r1, wm_full
    LI r4, 1
    SW r4, [r1]
    CMPI r3, 0
    JNE wc_done
    CALL gfx_release
wc_done:
    RET

; wm_free_owner: cierra todas las ventanas del proceso r1. Usa r0 a r6.
wm_free_owner:
    PUSH r10
    PUSH r11
    PUSH r12
    MOV r12, r1
    LI r10, win_table
    LI r11, NWIN
wf_loop:
    LW r0, [r10+W_USED]
    CMPI r0, 0
    JEQ wf_next
    LW r0, [r10+W_OWNER]
    CMP r0, r12
    JNE wf_next
    CALL wm_close
wf_next:
    ADDI r10, r10, W_SIZE
    ADDI r11, r11, -1
    CMPI r11, 0
    JNE wf_loop
    POP r12
    POP r11
    POP r10
    RET

; wm_blit: copia el contenido de la ventana r10 a la pantalla, recortado
; contra los cuatro bordes. Usa r0 a r7.
wm_blit:
    LW r1, [r10+W_X]
    LW r2, [r10+W_Y]
    LW r3, [r10+W_W]          ; r3 = columna final (sin incluir)
    LW r4, [r10+W_H]          ; r4 = fila final (sin incluir)
    LI r5, 0                  ; r5 = primera columna visible
    CMPI r1, 0
    JGE bl_x0
    SUB r5, r5, r1
bl_x0:
    LI r6, 0                  ; r6 = primera fila visible
    CMPI r2, 0
    JGE bl_y0
    SUB r6, r6, r2
bl_y0:
    LI r0, SCREEN_W
    SUB r0, r0, r1
    CMP r3, r0
    JLE bl_x1
    MOV r3, r0
bl_x1:
    LI r0, SCREEN_H
    SUB r0, r0, r2
    CMP r4, r0
    JLE bl_y1
    MOV r4, r0
bl_y1:
    CMP r5, r3
    JGE bl_done
    CMP r6, r4
    JGE bl_done
    SUB r3, r3, r5            ; r3 = pixeles por fila
    SUB r4, r4, r6            ; r4 = filas
    ADD r2, r2, r6
    LI r0, SCREEN_W
    MUL r2, r2, r0
    ADD r2, r2, r1
    ADD r2, r2, r5
    LI r0, FB_ADDR
    ADD r2, r2, r0            ; r2 = destino de la fila
    LW r0, [r10+W_W]
    MUL r6, r6, r0
    ADD r6, r6, r5
    LW r0, [r10+W_BASE]
    ADD r6, r6, r0            ; r6 = origen de la fila
bl_row:
    MOV r1, r6
    MOV r5, r2
    MOV r7, r3
bl_w16:                       ; de a 16 pixeles mientras se pueda
    CMPI r7, 16
    JLT bl_w4
    LW r0, [r1]
    SW r0, [r5]
    LW r0, [r1+4]
    SW r0, [r5+4]
    LW r0, [r1+8]
    SW r0, [r5+8]
    LW r0, [r1+12]
    SW r0, [r5+12]
    ADDI r1, r1, 16
    ADDI r5, r5, 16
    ADDI r7, r7, -16
    JMP bl_w16
bl_w4:
    CMPI r7, 4
    JLT bl_rest
    LW r0, [r1]
    SW r0, [r5]
    ADDI r1, r1, 4
    ADDI r5, r5, 4
    ADDI r7, r7, -4
    JMP bl_w4
bl_rest:
    CMPI r7, 0
    JEQ bl_next
    LB r0, [r1]
    SB r0, [r5]
    ADDI r1, r1, 1
    ADDI r5, r5, 1
    ADDI r7, r7, -1
    JMP bl_rest
bl_next:
    LW r0, [r10+W_W]
    ADD r6, r6, r0
    ADDI r2, r2, SCREEN_W
    ADDI r4, r4, -1
    CMPI r4, 0
    JNE bl_row
bl_done:
    RET

; wm_compose: arma la pantalla entera. Usa r0 a r7 y r9 a r13.
wm_compose:
    LI r9, screen_surface
    LI r1, 0
    LI r2, 0
    LI r3, SCREEN_W
    LI r4, SCREEN_H
    LI r5, COLOR_DESK
    CALL draw_rect
    LI r13, 0
cp_loop:
    LI r0, zcount
    LW r0, [r0]
    CMP r13, r0
    JGE cp_done
    LI r1, 4
    MUL r1, r13, r1
    LI r2, zorder
    ADD r1, r1, r2
    LW r10, [r1]
    ADDI r1, r13, 1           ; marco: azul la de arriba, gris las demas
    LI r5, 8
    CMP r1, r0
    JNE cp_color
    LI r5, 1
cp_color:
    LI r1, wm_focus           ; verde la que tiene el teclado
    LW r1, [r1]
    CMP r1, r10
    JNE cp_frame
    LI r5, 2
cp_frame:
    ; Solo se pinta lo que se ve del marco: la barra del titulo y los tres
    ; bordes. El medio lo va a cubrir el contenido. draw_rect deja en r5
    ; el mismo color, asi que sirve para los cuatro.
    LW r1, [r10+W_X]
    ADDI r1, r1, -1
    LW r2, [r10+W_Y]
    ADDI r2, r2, -TITLE_H
    LW r3, [r10+W_W]
    ADDI r3, r3, 2
    LI r4, TITLE_H
    CALL draw_rect
    LW r1, [r10+W_X]          ; borde izquierdo
    ADDI r1, r1, -1
    LW r2, [r10+W_Y]
    LI r3, 1
    LW r4, [r10+W_H]
    CALL draw_rect
    LW r1, [r10+W_X]          ; borde derecho
    LW r0, [r10+W_W]
    ADD r1, r1, r0
    LW r2, [r10+W_Y]
    LI r3, 1
    LW r4, [r10+W_H]
    CALL draw_rect
    LW r1, [r10+W_X]          ; borde de abajo
    ADDI r1, r1, -1
    LW r2, [r10+W_Y]
    LW r0, [r10+W_H]
    ADD r2, r2, r0
    LW r3, [r10+W_W]
    ADDI r3, r3, 2
    LI r4, 1
    CALL draw_rect
    LW r1, [r10+W_X]          ; boton de cierre
    LW r0, [r10+W_W]
    ADD r1, r1, r0
    ADDI r1, r1, -9
    LW r2, [r10+W_Y]
    ADDI r2, r2, -10
    LI r3, 9
    LI r4, 9
    LI r5, 12
    CALL draw_rect
    PUSH r13
    PUSH r10
    LW r7, [r10+W_W]          ; r7 = letras del titulo que entran
    ADDI r7, r7, -12
    LI r0, 6
    DIV r7, r7, r0
    ADDI r13, r10, W_TITLE
    LW r11, [r10+W_Y]
    ADDI r11, r11, -9
    LW r0, [r10+W_X]
    LW r1, [r10+W_W]
    LW r10, [r10+W_X]
    ADD r0, r0, r1
    ADDI r0, r0, -7
    PUSH r10
    MOV r10, r0
    LI r12, 15
    LI r1, 120                ; la x del boton de cierre
    CALL draw_char
    POP r10
    ADDI r10, r10, 2
cp_title:
    CMPI r7, 0
    JLE cp_title_done
    LB r1, [r13]
    CMPI r1, 0
    JEQ cp_title_done
    CALL draw_char
    ADDI r10, r10, 6
    ADDI r13, r13, 1
    ADDI r7, r7, -1
    JMP cp_title
cp_title_done:
    POP r10
    POP r13
    CALL wm_blit
    LI r0, 0
    SW r0, [r10+W_DIRTY]
    ADDI r13, r13, 1
    JMP cp_loop
cp_done:
    LI r0, wm_full
    LI r1, 0
    SW r1, [r0]
    RET

; wm_tick: en cada tic mira el raton y, si hace falta, redibuja.
; Usa todos los registros menos r8.
wm_tick:
    LI r0, zcount
    LW r0, [r0]
    CMPI r0, 0
    JEQ wt_ret
    CALL wm_keys
    LI r0, zcount
    LW r0, [r0]
    LI r1, MOUSE_X
    LW r11, [r1]              ; r11, r12 = posicion del raton
    LI r1, MOUSE_Y
    LW r12, [r1]
    LI r1, MOUSE_BTN
    LW r2, [r1]
    LI r1, 1
    AND r2, r2, r1            ; r2 = boton izquierdo ahora
    LI r1, wm_btn
    LW r3, [r1]               ; r3 = en el tic anterior
    SW r2, [r1]
    CMPI r2, 0
    JEQ wt_up
    CMPI r3, 0
    JNE wt_held
    CALL wm_press
    JMP wt_draw
wt_held:
    LI r1, wm_drag
    LW r10, [r1]
    CMPI r10, 0
    JEQ wt_draw
    LI r1, wm_dx
    LW r1, [r1]
    SUB r1, r11, r1           ; r1, r2 = posicion nueva de la ventana
    LI r2, wm_dy
    LW r2, [r2]
    SUB r2, r12, r2
    LW r0, [r10+W_W]          ; el titulo tiene que quedar a la vista
    LI r3, 20
    SUB r3, r3, r0
    CMP r1, r3
    JGE wt_cx1
    MOV r1, r3
wt_cx1:
    CMPI r1, SCREEN_W-20
    JLE wt_cx2
    LI r1, SCREEN_W-20
wt_cx2:
    CMPI r2, TITLE_H
    JGE wt_cy1
    LI r2, TITLE_H
wt_cy1:
    CMPI r2, SCREEN_H-1
    JLE wt_cy2
    LI r2, SCREEN_H-1
wt_cy2:
    LW r0, [r10+W_X]
    CMP r0, r1
    JNE wt_moved
    LW r0, [r10+W_Y]
    CMP r0, r2
    JEQ wt_draw
wt_moved:
    SW r1, [r10+W_X]
    SW r2, [r10+W_Y]
    LI r0, wm_full
    LI r1, 1
    SW r1, [r0]
    JMP wt_draw
wt_up:
    LI r1, wm_drag
    SW r2, [r1]
wt_draw:
    LI r0, zcount             ; pudo cerrarse la ultima
    LW r0, [r0]
    CMPI r0, 0
    JEQ wt_ret
    LI r1, wm_wait
    LW r2, [r1]
    CMPI r2, 0
    JLE wt_due
    ADDI r2, r2, -1
    SW r2, [r1]
    ; A mitad de la espera ya se puede copiar la ventana de arriba si es
    ; lo unico que cambio: asi lo que se escribe aparece enseguida.
    CMPI r2, WM_PERIOD-2
    JGT wt_ret
    LI r3, wm_full
    LW r3, [r3]
    CMPI r3, 0
    JNE wt_ret
    ADDI r2, r0, -1
    LI r3, 4
    MUL r2, r2, r3
    LI r1, zorder
    ADD r1, r1, r2
    LW r10, [r1]
    JMP wt_top
wt_due:
    LI r3, wm_full
    LW r3, [r3]
    CMPI r3, 0
    JNE wt_full
    ; Si lo unico que cambio es el contenido de la ventana de arriba, se
    ; copia esa sola: nada la tapa. Cualquier otro cambio rearma todo.
    LI r13, 0
wt_scan:
    LI r1, 4
    MUL r1, r13, r1
    LI r2, zorder
    ADD r1, r1, r2
    LW r10, [r1]
    ADDI r13, r13, 1
    CMP r13, r0
    JGE wt_top
    LW r1, [r10+W_DIRTY]
    CMPI r1, 0
    JNE wt_full
    JMP wt_scan
wt_top:
    LW r1, [r10+W_DIRTY]
    CMPI r1, 0
    JEQ wt_ret
    CALL wm_blit
    LI r0, 0
    SW r0, [r10+W_DIRTY]
    JMP wt_rearm
wt_full:
    CALL wm_compose
wt_rearm:
    LI r1, wm_wait
    LI r2, WM_PERIOD
    SW r2, [r1]
wt_ret:
    RET

; wm_press: el boton izquierdo se acaba de apretar en (r11, r12).
wm_press:
    LI r13, zcount
    LW r13, [r13]
pr_find:
    ADDI r13, r13, -1         ; de arriba hacia abajo
    CMPI r13, 0
    JLT wm_unfocus            ; clic fuera de toda ventana
    LI r1, 4
    MUL r1, r13, r1
    LI r2, zorder
    ADD r1, r1, r2
    LW r10, [r1]
    LW r1, [r10+W_X]
    ADDI r2, r1, -1
    CMP r11, r2
    JLT pr_find
    LW r0, [r10+W_W]
    ADD r2, r1, r0
    CMP r11, r2
    JGT pr_find
    LW r3, [r10+W_Y]
    ADDI r2, r3, -TITLE_H
    CMP r12, r2
    JLT pr_find
    LW r0, [r10+W_H]
    ADD r2, r3, r0
    CMP r12, r2
    JGT pr_find
    LI r4, zcount             ; la trae al frente
    LW r4, [r4]
    ADDI r4, r4, -1
    CMP r13, r4
    JEQ pr_top
    LI r1, 4
    MUL r1, r13, r1
    LI r2, zorder
    ADD r1, r1, r2
pr_shift:
    CMP r13, r4
    JGE pr_shift_done
    LW r0, [r1+4]
    SW r0, [r1]
    ADDI r1, r1, 4
    ADDI r13, r13, 1
    JMP pr_shift
pr_shift_done:
    SW r10, [r1]
    LI r0, wm_full
    LI r1, 1
    SW r1, [r0]
pr_top:
    LW r0, [r10+W_KEYS]       ; el teclado va a esta ventana si lo pidio
    CMPI r0, 0
    JNE pr_focus
    CALL wm_unfocus
    JMP pr_place
pr_focus:
    LI r1, wm_focus
    LW r0, [r1]
    CMP r0, r10
    JEQ pr_place
    SW r10, [r1]
    LI r1, wm_full
    LI r0, 1
    SW r0, [r1]
pr_place:
    LW r1, [r10+W_X]
    LW r3, [r10+W_Y]
    SUB r5, r11, r1           ; r5, r6 = posicion dentro de la ventana
    SUB r6, r12, r3
    CMPI r6, 0
    JGE pr_content
    LW r0, [r10+W_W]          ; en el titulo: cerrar o arrastrar
    ADDI r0, r0, -9
    CMP r5, r0
    JLT pr_drag
    CALL wm_close
    CALL wake_all             ; su programa se entera en la proxima llamada
    RET
pr_drag:
    LI r0, wm_drag
    SW r10, [r0]
    LI r0, wm_dx
    SW r5, [r0]
    LI r0, wm_dy
    SW r6, [r0]
    RET
pr_content:
    CMPI r5, 0                ; el borde no cuenta
    JLT pr_ret
    LW r0, [r10+W_W]
    CMP r5, r0
    JGE pr_ret
    LW r0, [r10+W_H]
    CMP r6, r0
    JGE pr_ret
    LW r7, [r10+W_NBTN]
    ADDI r4, r10, W_BTNS
pr_btn:
    CMPI r7, 0
    JEQ pr_click
    LW r0, [r4]
    CMP r5, r0
    JLT pr_btn_next
    LW r1, [r4+8]
    ADD r0, r0, r1
    CMP r5, r0
    JGE pr_btn_next
    LW r0, [r4+4]
    CMP r6, r0
    JLT pr_btn_next
    LW r1, [r4+12]
    ADD r0, r0, r1
    CMP r6, r0
    JGE pr_btn_next
    LI r1, EV_BUTTON
    LW r2, [r4+16]
    LI r3, 0
    JMP wm_post
pr_btn_next:
    ADDI r4, r4, 20
    ADDI r7, r7, -1
    JMP pr_btn
pr_click:
    LI r1, EV_CLICK
    MOV r2, r5
    MOV r3, r6
    JMP wm_post
pr_ret:
    RET

; ------------------------------------------------------------
; Acceso a la memoria del proceso que llama (r8 = su PCB)
; ------------------------------------------------------------

; ubuf_check: r2 = puntero, r3 = largo -> r0 = direccion fisica, o 0 si el
; bufer no cabe entero en la memoria del proceso. Conserva r2 y r3.
ubuf_check:
    LW r4, [r8+P_LIMIT]
    CMP r4, r3
    JLTU ubuf_bad             ; largo > limite
    SUB r4, r4, r3
    CMP r4, r2
    JLTU ubuf_bad             ; puntero > limite - largo
    LW r0, [r8+P_BASE]
    ADD r0, r0, r2
    RET
ubuf_bad:
    LI r0, 0
    RET

; copy_user_str: r1 = texto del proceso, r2 = destino en el kernel,
; r3 = tamano del destino. Devuelve 0, o -1 si no cabe o se sale de su memoria.
copy_user_str:
    LW r4, [r8+P_BASE]
    LW r5, [r8+P_LIMIT]
cus_loop:
    CMPI r3, 0
    JEQ cus_bad
    CMP r1, r5
    JGEU cus_bad
    ADD r6, r4, r1
    LB r7, [r6]
    SB r7, [r2]
    CMPI r7, 0
    JEQ cus_ok
    ADDI r1, r1, 1
    ADDI r2, r2, 1
    ADDI r3, r3, -1
    JMP cus_loop
cus_ok:
    LI r0, 0
    RET
cus_bad:
    LI r0, -1
    RET

; fd_slot: r1 = descriptor -> r0 = su lugar en ftable, o 0 si no es un
; archivo abierto por este proceso. Conserva r2 y r3.
fd_slot:
    CMPI r1, NFILES
    JGEU fd_bad
    LI r0, F_SIZE
    MUL r0, r1, r0
    LI r4, ftable
    ADD r0, r0, r4
    LW r4, [r0+F_USED]
    CMPI r4, 1
    JNE fd_bad
    LW r4, [r0+F_OWNER]
    CMP r4, r8
    JNE fd_bad
    RET
fd_bad:
    LI r0, 0
    RET

; ------------------------------------------------------------
; Sistema de archivos
; La tabla de asignacion y el directorio se mantienen en memoria y se
; vuelven a escribir enteros despues de cada cambio.
; ------------------------------------------------------------

; fs_mount: valida el superbloque y carga tabla y directorio.
; Sin un disco valido no hay sistema: avisa y detiene la maquina.
fs_mount:
    LI r1, 0
    LI r2, secbuf
    CALL disk_read
    CMPI r0, 0
    JNE fs_mount_bad
    LI r2, secbuf
    LW r3, [r2]
    LI r4, FS_MAGIC
    CMP r3, r4
    JNE fs_mount_bad
    LI r4, 0                  ; el grupo de cada usuario esta en el superbloque,
fs_mount_grp:                 ; del byte 16 al 23 (0 = sin grupo; lo demas no vale)
    ADD r5, r2, r4
    LB r6, [r5+16]
    CMPI r6, 0
    JLT fs_mount_grp_none
    CMPI r6, 7
    JLE fs_mount_grp_put
fs_mount_grp_none:
    LI r6, 0
fs_mount_grp_put:
    LI r5, grp_table
    ADD r5, r5, r4
    SB r6, [r5]
    ADDI r4, r4, 1
    CMPI r4, 8
    JNE fs_mount_grp
    LI r5, grp_table          ; el sistema no tiene grupo
    LI r6, 0
    SB r6, [r5]
    LW r3, [r2+4]             ; la version dice cuanto ocupa el directorio
    LI r5, 4                  ; y si despues viene el sector de fechas (r7)
    LI r7, 0
    CMPI r3, 1
    JEQ fs_mount_ver
    LI r5, DIR_MAX
    CMPI r3, 2
    JEQ fs_mount_ver
    LI r7, 1
    CMPI r3, FS_VERSION
    JNE fs_mount_bad
fs_mount_ver:
    LI r4, fs_dates
    SW r7, [r4]
    LI r6, SEC_ENTRIES
    MUL r6, r5, r6
    LI r4, fs_entries
    SW r6, [r4]
    ADDI r5, r5, FAT_SECTORS  ; tabla, directorio y fechas, que van juntos
    ADD r5, r5, r7
    LI r4, fs_meta
    SW r5, [r4]
    ADDI r5, r5, FAT_START    ; primer sector de datos
    LI r4, fs_data
    SW r5, [r4]
    LW r3, [r2+8]             ; total de sectores
    CMP r3, r5
    JLE fs_mount_bad
    CMPI r3, MAX_SECTORS
    JGT fs_mount_bad
    LI r4, DISK_SIZE
    LW r4, [r4]
    CMP r4, r3
    JLT fs_mount_bad
    LI r4, fs_total
    SW r3, [r4]
    LI r1, FAT_START
    LI r2, fat_cache
    LI r3, fs_meta
    LW r3, [r3]
    CALL disk_read_range
    CMPI r0, 0
    JNE fs_mount_bad
    RET
fs_mount_bad:
    LI r1, str_nodisk
    CALL kputs
    HALT

; fs_flush: escribe la tabla y el directorio (son contiguos en el disco).
fs_flush:
    LI r1, FAT_START
    LI r2, fat_cache
    LI r3, fs_meta
    LW r3, [r3]
    JMP disk_write_range

; entry_id: r1 = entrada de directorio -> r0 = su numero + 1
entry_id:
    LI r2, dir_cache
    SUB r0, r1, r2
    LI r2, D_ENTRY
    DIV r0, r0, r2
    ADDI r0, r0, 1
    RET

; entry_parent: r1 = carpeta (numero de entrada + 1, o 0) -> r0 = la de arriba
entry_parent:
    LI r0, 0
    CMPI r1, 0
    JEQ entry_parent_done
    ADDI r0, r1, -1
    LI r2, D_ENTRY
    MUL r0, r0, r2
    LI r2, dir_cache
    ADD r0, r0, r2
    LB r0, [r0+D_PARENT]
entry_parent_done:
    RET

; path_leaf: r1 = ruta en la memoria del proceso, que nombra un archivo o
; una carpeta. Deja el ultimo nombre en namebuf y la carpeta donde hay que
; buscarlo en lk_parent. Devuelve 0, o -1 si la ruta no sirve.
; Conserva de r8 en adelante.
path_leaf:
    CALL path_leaf_nf
    CMPI r0, 0
    JNE path_leaf_bad
path_leaf_again:
    LI r1, namebuf
    CALL fs_lookup
    CMPI r0, 0
    JEQ path_leaf_done
    LB r3, [r0+D_KIND]
    CMPI r3, 3
    JNE path_leaf_done
    MOV r1, r0                ; es un enlace por ruta: se sigue desde su carpeta
    LI r2, path_empty
    CALL link_splice
    CMPI r0, 0
    JNE path_leaf_bad
    LI r4, lk_parent
    LW r4, [r4]
    LI r5, pw_start
    SW r4, [r5]
    LI r2, 1
    CALL path_walk
    CMPI r0, 0
    JLT path_leaf_bad
    LI r4, lk_parent
    SW r0, [r4]
    JMP path_leaf_again
path_leaf_done:
    LI r0, 0
    RET

; path_leaf_nf: como path_leaf, pero si el ultimo nombre es un enlace por ruta
; no lo sigue: para lo que trabaja sobre el enlace (borrarlo, renombrarlo) o
; pregunta si el nombre esta libre.
path_leaf_nf:
    LI r2, pathbuf
    LI r3, PATH_MAX
    CALL copy_user_str
    CMPI r0, 0
    JNE path_leaf_bad
    LI r2, 1
    CALL path_walk
    CMPI r0, 0
    JLT path_leaf_bad
    LI r4, lk_parent
    SW r0, [r4]
    LI r0, 0
    RET
path_leaf_bad:
    LI r0, -1
    RET

; path_walk: recorre la ruta que esta en pathbuf, desde la raiz si empieza
; con una barra y si no desde la carpeta actual del proceso. "." es la
; misma carpeta y ".." la de arriba. Con r2 = 1 el ultimo nombre no se
; recorre: queda en namebuf. Con r2 = 0 todos tienen que ser carpetas.
; Devuelve en r0 la carpeta a la que llego, o -1. Deja en path_slash si la
; ruta tenia alguna barra. Conserva de r8 en adelante.
path_walk:
    PUSH r9
    PUSH r10
    PUSH r11
    MOV r11, r2
    LI r9, pathbuf            ; r9 = por donde va
    LW r10, [r8+P_CWD]        ; r10 = carpeta en la que esta
    LI r3, 0
    LI r4, path_slash
    SW r3, [r4]
    LI r4, pw_blocked
    SW r3, [r4]
    LI r4, pw_start           ; siguiendo un enlace se sale de la carpeta del
    LW r3, [r4]               ; enlace, no de la actual
    CMPI r3, -1
    JEQ pw_first
    MOV r10, r3
    LI r3, -1
    SW r3, [r4]
    LB r2, [r9]
    CMPI r2, '/'
    JNE pw_next
    LI r10, 0
    JMP pw_next
pw_first:
    LB r2, [r9]
    CMPI r2, '/'
    JNE pw_rel
    LI r10, 0
    JMP pw_next
pw_rel:
    MOV r1, r10               ; una ruta que sale de la carpeta actual: hay que
    CALL dir_reach            ; poder estar en ella (pudo volverse privada, o el
    CMPI r0, 0                ; proceso cambio de usuario estando adentro)
    JNE pw_next
    LI r4, pw_blocked
    LI r3, 1
    SW r3, [r4]
    LI r4, pw_lenient         ; al lanzar un programa se sigue: un nombre solo
    LW r3, [r4]               ; todavia se busca en la raiz
    CMPI r3, 0
    JEQ pw_bad
pw_next:
    LB r2, [r9]
    CMPI r2, '/'
    JNE pw_comp
    LI r3, 1
    LI r4, path_slash
    SW r3, [r4]
    ADDI r9, r9, 1
    JMP pw_next
pw_comp:
    CMPI r2, 0
    JEQ pw_end
    LI r1, namebuf
    LI r2, 24
    CALL memzero
    LI r4, namebuf
    LI r5, 0
pw_copy:
    LB r2, [r9]
    CMPI r2, 0
    JEQ pw_copied
    CMPI r2, '/'
    JEQ pw_copied
    CMPI r5, NAME_MAX-1       ; un nombre mas largo no se recorta: no sirve
    JGE pw_bad
    SB r2, [r4]
    ADDI r4, r4, 1
    ADDI r5, r5, 1
    ADDI r9, r9, 1
    JMP pw_copy
pw_copied:
    MOV r4, r9                ; r2 = lo que sigue despues de las barras
pw_peek:
    LB r2, [r4]
    CMPI r2, '/'
    JNE pw_peeked
    ADDI r4, r4, 1
    JMP pw_peek
pw_peeked:
    LI r5, namebuf            ; r6 = 1 si es ".", 2 si es ".."
    LI r6, 0
    LB r3, [r5]
    CMPI r3, '.'
    JNE pw_class
    LB r3, [r5+1]
    CMPI r3, 0
    JNE pw_dots
    LI r6, 1
    JMP pw_class
pw_dots:
    CMPI r3, '.'
    JNE pw_class
    LB r3, [r5+2]
    CMPI r3, 0
    JNE pw_class
    LI r6, 2
pw_class:
    CMPI r2, 0
    JNE pw_dir
    CMPI r11, 1
    JNE pw_dir
    CMPI r6, 0                ; el ultimo nombre: "." y ".." no nombran un archivo
    JNE pw_bad
    MOV r0, r10
    JMP pw_ret
pw_dir:
    CMPI r6, 1
    JEQ pw_next
    CMPI r6, 2
    JNE pw_enter
    MOV r1, r10
    CALL entry_parent
    MOV r10, r0
    JMP pw_next
pw_enter:
    LI r4, lk_parent
    SW r10, [r4]
    LI r1, namebuf
    CALL fs_lookup
    CMPI r0, 0
    JEQ pw_bad
    LB r3, [r0+D_KIND]
    CMPI r3, 3
    JNE pw_folder
    MOV r1, r0                ; un enlace por ruta en el camino: la ruta pasa a
    MOV r2, r9                ; ser su destino mas lo que faltaba, y se sigue
pw_link_rest:                 ; desde la carpeta donde esta el enlace
    LB r3, [r2]
    CMPI r3, '/'
    JNE pw_link_go
    ADDI r2, r2, 1
    JMP pw_link_rest
pw_link_go:
    CALL link_splice
    CMPI r0, 0
    JNE pw_bad
    LI r9, pathbuf
    LB r2, [r9]
    CMPI r2, '/'
    JNE pw_next
    LI r10, 0
    JMP pw_next
pw_folder:
    LB r3, [r0+D_KIND]
    CMPI r3, 1
    JNE pw_bad
    PUSH r0                   ; por una carpeta privada de otro no se pasa
    MOV r1, r0
    LI r2, 0
    CALL entry_may
    MOV r3, r0
    POP r0
    CMPI r3, 0
    JEQ pw_bad
    MOV r1, r0
    CALL entry_id
    MOV r10, r0
    JMP pw_next
pw_end:
    CMPI r11, 1
    JEQ pw_bad
    MOV r0, r10
    JMP pw_ret
pw_bad:
    LI r0, -1
pw_ret:
    POP r11
    POP r10
    POP r9
    RET

; fs_lookup: r1 = nombre -> r0 = su entrada en la carpeta lk_parent, o 0
fs_lookup:
    MOV r7, r1
    LI r5, dir_cache
    LI r6, fs_entries
    LW r6, [r6]
fs_lookup_loop:
    LB r2, [r5+D_USED]
    CMPI r2, 1
    JNE fs_lookup_next
    LB r2, [r5+D_PARENT]
    LI r3, lk_parent
    LW r3, [r3]
    CMP r2, r3
    JNE fs_lookup_next
    MOV r1, r7
    MOV r2, r5
    CALL strcmp
    CMPI r0, 0
    JEQ fs_lookup_found
fs_lookup_next:
    ADDI r5, r5, D_ENTRY
    ADDI r6, r6, -1
    CMPI r6, 0
    JNE fs_lookup_loop
    LI r0, 0
    RET
fs_lookup_found:
    MOV r0, r5
    RET

; sector_ok: r1 = sector -> r0 = 1 si es un sector de datos del disco
sector_ok:
    LI r0, 0
    LI r2, fs_data
    LW r2, [r2]
    CMP r1, r2
    JLT sector_ok_done
    LI r2, fs_total
    LW r2, [r2]
    CMP r1, r2
    JGE sector_ok_done
    LI r0, 1
sector_ok_done:
    RET

; fat_get: r1 = sector -> r0 = el que le sigue, o 0 si r1 no es valido.
; (0 nunca es un sector de datos, asi que sirve como "cadena rota".)
fat_get:
    CALL sector_ok
    CMPI r0, 0
    JEQ fat_get_done
    ADD r2, r1, r1
    ADD r2, r2, r2
    LI r0, fat_cache
    ADD r2, r2, r0
    LW r0, [r2]
fat_get_done:
    RET

; fs_alloc: reserva un sector libre -> r0 = sector, o 0 si el disco esta lleno
fs_alloc:
    LI r1, fs_data
    LW r1, [r1]
    LI r2, fs_total
    LW r2, [r2]
    ADD r3, r1, r1
    ADD r3, r3, r3
    LI r4, fat_cache
    ADD r3, r3, r4
fs_alloc_loop:
    CMP r1, r2
    JGE fs_alloc_none
    LW r4, [r3]
    CMPI r4, 0
    JEQ fs_alloc_take
    ADDI r1, r1, 1
    ADDI r3, r3, 4
    JMP fs_alloc_loop
fs_alloc_take:
    LI r4, -1
    SW r4, [r3]
    MOV r0, r1
    RET
fs_alloc_none:
    LI r0, 0
    RET

; fs_free_chain: r1 = el enlace al primer sector. Libera la cadena, saltando
; los huecos; se detiene ante un enlace invalido y nunca da mas pasos que
; sectores tiene el disco.
fs_free_chain:
    MOV r6, r1
    LI r5, MAX_SECTORS
fs_free_loop:
    CMPI r5, 0
    JEQ fs_free_done
    CMPI r6, 0
    JLE fs_free_done
    LI r1, 0xFFFF             ; un hueco no tiene nada que soltar: sigue lo
    AND r6, r6, r1            ; que viene despues de el
    MOV r1, r6
    CALL sector_ok
    CMPI r0, 0
    JEQ fs_free_done
    ADD r2, r6, r6
    ADD r2, r2, r2
    LI r3, fat_cache
    ADD r2, r2, r3
    LW r6, [r2]
    LI r3, 0
    SW r3, [r2]
    ADDI r5, r5, -1
    JMP fs_free_loop
fs_free_done:
    RET

; entry_open: r1 = entrada de directorio -> r0 = 1 si algun proceso la tiene abierta
; entry_writer: r1 = entrada de directorio -> r0 = 1 si alguien la tiene
; abierta para escribir
entry_writer:
    LI r4, ftable
    LI r5, NFILES
entry_writer_loop:
    LW r6, [r4+F_USED]
    CMPI r6, 1
    JNE entry_writer_next
    LW r6, [r4+F_ENTRY]
    CMP r6, r1
    JNE entry_writer_next
    LW r6, [r4+F_MODE]
    CMPI r6, 0
    JNE entry_writer_yes
entry_writer_next:
    ADDI r4, r4, F_SIZE
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE entry_writer_loop
    LI r0, 0
    RET
entry_writer_yes:
    LI r0, 1
    RET

entry_open:
    LI r4, ftable
    LI r5, NFILES
entry_open_loop:
    LW r6, [r4+F_USED]
    CMPI r6, 1
    JNE entry_open_next
    LW r6, [r4+F_ENTRY]
    CMP r6, r1
    JEQ entry_open_yes
entry_open_next:
    ADDI r4, r4, F_SIZE
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE entry_open_loop
    LI r0, 0
    RET
entry_open_yes:
    LI r0, 1
    RET

; ------------------------------------------------------------
; Disco
; ------------------------------------------------------------

; disk_read / disk_write: r1 = sector, r2 = direccion -> r0 = 0 si salio bien
disk_read:
    LI r4, 1
    JMP disk_io
disk_write:
    LI r4, 2
disk_io:
    LI r3, DISK_SECTOR
    SW r1, [r3]
    LI r3, DISK_ADDR
    SW r2, [r3]
    LI r3, DISK_CMD
    SW r4, [r3]
    LI r3, DISK_STATUS
    LW r0, [r3]
    RET

; disk_read_range / disk_write_range: r1 = primer sector, r2 = direccion,
; r3 = cantidad -> r0 = 0 si salio bien
disk_read_range:
    LI r7, 1
    JMP disk_range
disk_write_range:
    LI r7, 2
disk_range:
    MOV r5, r3
disk_range_loop:
    LI r0, 0
    CMPI r5, 0
    JEQ disk_range_done
    LI r3, DISK_SECTOR
    SW r1, [r3]
    LI r3, DISK_ADDR
    SW r2, [r3]
    LI r3, DISK_CMD
    SW r7, [r3]
    LI r3, DISK_STATUS
    LW r0, [r3]
    CMPI r0, 0
    JNE disk_range_done
    ADDI r1, r1, 1
    ADDI r2, r2, SECTOR
    ADDI r5, r5, -1
    JMP disk_range_loop
disk_range_done:
    RET

; ------------------------------------------------------------
; Procesos
; ------------------------------------------------------------

; pid_of: r1 = PCB -> r0 = pid
pid_of:
    LI r2, proc_table
    SUB r0, r1, r2
    LI r2, P_SIZE
    DIV r0, r0, r2
    RET

; pcb_of: r1 = pid -> r0 = PCB
pcb_of:
    LI r2, P_SIZE
    MUL r0, r1, r2
    LI r2, proc_table
    ADD r0, r0, r2
    RET

; proc_free: r1 = PCB. Cierra sus archivos, devuelve su memoria y libera
; la entrada. Todas las formas de terminar un proceso pasan por aca.
proc_free:
    PUSH r1
    LI r4, gfx_owner          ; si tenia la pantalla, se apaga y queda libre
    LW r4, [r4]
    CMP r4, r1
    JNE proc_free_nogfx
    CALL gfx_release
    LW r1, [sp]
proc_free_nogfx:
    CALL wm_free_owner        ; cierra sus ventanas
    LW r1, [sp]
    LI r4, ftable
    LI r5, NFILES
proc_free_files:
    LW r6, [r4+F_OWNER]
    CMP r6, r1
    JNE proc_free_next
    LI r6, 0
    SW r6, [r4+F_USED]
proc_free_next:
    ADDI r4, r4, F_SIZE
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE proc_free_files
    LI r4, net_ports          ; su puerto de red queda libre
    LI r5, NPORT
proc_free_ports:
    LW r6, [r4+N_OWNER]
    CMP r6, r1
    JNE proc_free_pnext
    LI r6, 0
    SW r6, [r4+N_PORT]
    SW r6, [r4+N_OWNER]
proc_free_pnext:
    ADDI r4, r4, N_SIZE
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE proc_free_ports
    LI r6, 0
    SW r6, [r1+P_WAIT]
    SW r6, [r1+P_SLEEP]
    LI r4, pad_owner          ; si tenia el mando, queda libre
    LW r5, [r4]
    CMP r5, r1
    JNE proc_free_nopad
    SW r6, [r4]
proc_free_nopad:
    CALL pipe_drop
    LW r1, [r1+P_BASE]
    CALL kfree
    LW r1, [sp]
    LW r4, [r1+P_PARENT]      ; le deja su codigo de salida al que lo lanzo
    CMPI r4, 0
    JEQ proc_free_end
    LW r5, [r1+P_CODE]
    CALL pid_of
    ADD r4, r4, r0
    SB r5, [r4+P_CODES]
proc_free_end:
    POP r1
    LI r2, ST_FREE
    SW r2, [r1+P_STATE]
    RET

; wake_all: pasa a listos todos los procesos bloqueados; cada uno
; repite su llamada y vuelve a bloquearse si todavia no puede seguir.
wake_all:
    LI r4, proc_table
    LI r5, NPROC
wake_loop:
    LW r6, [r4+P_STATE]
    CMPI r6, ST_BLOCKED
    JNE wake_next
    LI r6, ST_READY
    SW r6, [r4+P_STATE]
wake_next:
    ADDI r4, r4, P_SIZE
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE wake_loop
    RET

; spawn_by_name: r1 = nombre del programa, r2 = argumentos (ambos en
; memoria del kernel). Lo carga desde el disco y crea el proceso.
; Devuelve el pid en r0, o -1 si no existe, es muy grande, no hay lugar
; en la tabla, no hay memoria o el disco fallo.
;
; El proceso arranca con r1 apuntando a sus argumentos, que quedan en los
; ultimos ARG_MAX bytes de su memoria; la pila empieza justo debajo.
spawn_by_name:
    PUSH r8
    PUSH r9
    PUSH r10
    PUSH r11
    PUSH r12
    MOV r8, r1
    MOV r12, r2
    CALL fs_lookup
spawn_follow:
    CMPI r0, 0
    JEQ spawn_fail
    LB r3, [r0+D_KIND]
    CMPI r3, 3
    JNE spawn_found
    MOV r1, r0                ; un enlace por ruta a un programa
    LI r2, path_empty
    CALL link_splice
    CMPI r0, 0
    JNE spawn_fail
    LI r4, lk_parent
    LW r4, [r4]
    LI r5, pw_start
    SW r4, [r5]
    LI r2, 1
    CALL path_walk
    CMPI r0, 0
    JLT spawn_fail
    LI r4, lk_parent
    SW r0, [r4]
    LI r1, namebuf
    CALL fs_lookup
    JMP spawn_follow
spawn_found:
    MOV r10, r0               ; un programa se puede lanzar por cualquiera de sus nombres
    CALL entry_resolve
    CMPI r0, 0
    JNE spawn_fail
    MOV r1, r10               ; un archivo privado de otro no se lanza
    LI r2, 0
    CALL entry_may
    CMPI r0, 0
    JEQ spawn_fail
    LI r4, spawn_lent         ; un programa prestado corre con el usuario de su dueno
    LI r5, -1
    SW r5, [r4]
    LB r5, [r10+D_LOCK]
    LI r6, L_LENT
    AND r6, r5, r6
    CMPI r6, 0
    JEQ spawn_own
    LI r6, L_OWNER
    AND r5, r5, r6
    LI r6, 1
    SHR r5, r5, r6
    SW r5, [r4]
spawn_own:
    MOV r9, r10               ; r9 = entrada de directorio
    LW r2, [r9+D_SIZE]
    CMPI r2, 1
    JLT spawn_fail
    CMPI r2, PROG_MAX
    JGT spawn_fail
    LI r10, proc_table
    LI r3, NPROC
spawn_slot_loop:
    LW r4, [r10+P_STATE]
    CMPI r4, ST_FREE
    JEQ spawn_alloc
    ADDI r10, r10, P_SIZE
    ADDI r3, r3, -1
    CMPI r3, 0
    JNE spawn_slot_loop
    JMP spawn_fail
spawn_alloc:
    LI r1, PROC_MEM
    CALL kmalloc
    CMPI r0, 0
    JEQ spawn_fail
    MOV r11, r0               ; r11 = memoria del proceso
    MOV r1, r11
    LI r2, PROC_MEM
    CALL memzero              ; no se filtran datos del proceso anterior
    MOV r1, r10
    LI r2, P_SIZE
    CALL memzero

    LW r6, [r9+D_SIZE]        ; r6 = sectores a leer
    ADDI r6, r6, SECTOR-1
    LI r3, SECTOR
    DIV r6, r6, r3
    LI r7, 0                  ; r7 = sector del archivo que toca
    MOV r5, r11               ; r5 = destino
spawn_load:
    CMP r7, r6
    JGE spawn_init
    PUSH r5
    PUSH r6
    PUSH r7
    MOV r1, r9
    MOV r2, r7
    CALL file_map
    POP r7
    POP r6
    POP r5
    CMPI r0, 1
    JEQ spawn_sector
    CMPI r0, 2
    JNE spawn_load_bad
    MOV r1, r5                ; un hueco: ceros
    LI r2, SECTOR
    CALL memzero
    JMP spawn_next
spawn_sector:
    MOV r2, r5
    CALL disk_read
    CMPI r0, 0
    JNE spawn_load_bad
spawn_next:
    ADDI r5, r5, SECTOR
    ADDI r7, r7, 1
    JMP spawn_load
spawn_load_bad:
    MOV r1, r11
    CALL kfree
    JMP spawn_fail

spawn_init:
    SW r11, [r10+P_BASE]
    LI r1, PROC_MEM
    SW r1, [r10+P_LIMIT]
    LI r1, PROC_MEM-ARG_MAX
    SW r1, [r10+P_REGS+4]     ; r1 del proceso = sus argumentos
    SW r1, [r10+P_REGS+56]    ; la pila arranca debajo de ellos
    ADD r2, r11, r1
    MOV r1, r12
    LI r3, ARG_MAX-1
    CALL strncpy
    MOV r1, r8
    ADDI r2, r10, P_NAME
    LI r3, NAME_MAX-1
    CALL strncpy
    LI r1, 0
    SW r1, [r10+P_IN]
    SW r1, [r10+P_OUT]
    SW r1, [r10+P_EOF]
    SW r1, [r10+P_PUTS]
    SW r1, [r10+P_CWD]
    SW r1, [r10+P_UID]
    SW r1, [r10+P_CALLER]
    SW r1, [r10+P_PARENT]
    SW r1, [r10+P_CODE]
    SW r1, [r10+P_CODES]
    SW r1, [r10+P_CODES+4]
    SW r1, [r10+P_INT]
    LI r1, 3
    SW r1, [r10+P_STATUS]     ; modo usuario con interrupciones
    LI r1, ST_READY
    SW r1, [r10+P_STATE]
    MOV r1, r10
    CALL pid_of
    JMP spawn_done
spawn_fail:
    LI r0, -1
spawn_done:
    POP r12
    POP r11
    POP r10
    POP r9
    POP r8
    RET

; ------------------------------------------------------------
; Asignador de memoria
; Lista enlazada de bloques libres ordenada por direccion.
; Cada bloque empieza con [tamano total, siguiente libre].
; ------------------------------------------------------------

; kmalloc: r1 = bytes pedidos -> r0 = direccion, o 0 si no hay memoria
kmalloc:
    ADDI r1, r1, 11           ; cabecera de 8 bytes y redondeo a 4
    LI r2, -4
    AND r1, r1, r2
    LI r2, free_head          ; r2 = enlace que apunta al bloque actual
    LW r3, [r2]
km_loop:
    CMPI r3, 0
    JEQ km_fail
    LW r4, [r3]
    CMP r4, r1
    JGE km_fit
    ADDI r2, r3, 4
    LW r3, [r3+4]
    JMP km_loop
km_fit:
    SUB r5, r4, r1
    CMPI r5, 16
    JLT km_whole
    ADD r6, r3, r1            ; parte el bloque: lo que sobra sigue libre
    SW r5, [r6]
    LW r7, [r3+4]
    SW r7, [r6+4]
    SW r1, [r3]
    SW r6, [r2]
    JMP km_done
km_whole:
    LW r7, [r3+4]
    SW r7, [r2]
km_done:
    ADDI r0, r3, 8
    RET
km_fail:
    LI r0, 0
    RET

; kfree: r1 = direccion devuelta por kmalloc
kfree:
    ADDI r1, r1, -8
    LI r2, free_head
    LW r3, [r2]
kf_find:
    CMPI r3, 0
    JEQ kf_insert
    CMP r3, r1
    JGE kf_insert
    ADDI r2, r3, 4
    LW r3, [r3+4]
    JMP kf_find
kf_insert:
    SW r3, [r1+4]
    SW r1, [r2]
    CMPI r3, 0                ; se fusiona con el bloque siguiente si es contiguo
    JEQ kf_prev
    LW r4, [r1]
    ADD r5, r1, r4
    CMP r5, r3
    JNE kf_prev
    LW r5, [r3]
    ADD r4, r4, r5
    SW r4, [r1]
    LW r5, [r3+4]
    SW r5, [r1+4]
kf_prev:
    LI r4, free_head          ; y con el anterior
    CMP r2, r4
    JEQ kf_done
    ADDI r2, r2, -4
    LW r4, [r2]
    ADD r5, r2, r4
    CMP r5, r1
    JNE kf_done
    LW r5, [r1]
    ADD r4, r4, r5
    SW r4, [r2]
    LW r5, [r1+4]
    SW r5, [r2+4]
kf_done:
    RET

; ------------------------------------------------------------
; Utilidades
; ------------------------------------------------------------

; memzero: r1 = direccion, r2 = bytes (multiplo de 4)
memzero:
    LI r3, 0
mz_loop:
    CMPI r2, 0
    JLE mz_done
    SW r3, [r1]
    ADDI r1, r1, 4
    ADDI r2, r2, -4
    JMP mz_loop
mz_done:
    RET

; strcmp: r1, r2 = textos -> r0 = 0 si son iguales
strcmp:
    LB r3, [r1]
    LB r4, [r2]
    CMP r3, r4
    JNE strcmp_ne
    CMPI r3, 0
    JEQ strcmp_eq
    ADDI r1, r1, 1
    ADDI r2, r2, 1
    JMP strcmp
strcmp_eq:
    LI r0, 0
    RET
strcmp_ne:
    LI r0, 1
    RET

; strncpy: copia hasta r3 caracteres de r1 a r2. El destino tiene que
; estar en cero de antemano: no se escribe el 0 final.
strncpy:
    CMPI r3, 0
    JEQ strncpy_done
    LB r4, [r1]
    CMPI r4, 0
    JEQ strncpy_done
    SB r4, [r2]
    ADDI r1, r1, 1
    ADDI r2, r2, 1
    ADDI r3, r3, -1
    JMP strncpy
strncpy_done:
    RET

; kputs: r1 = texto terminado en 0
kputs:
    LI r3, CONSOLE
kputs_loop:
    LB r2, [r1]
    CMPI r2, 0
    JEQ kputs_done
    SB r2, [r3]
    ADDI r1, r1, 1
    JMP kputs_loop
kputs_done:
    RET

; kputdec: r1 = numero no negativo
kputdec:
    LI r2, 10
    LI r4, 0
    LI r5, CONSOLE
kputdec_digit:
    MOD r3, r1, r2
    ADDI r3, r3, '0'
    PUSH r3
    ADDI r4, r4, 1
    DIV r1, r1, r2
    CMPI r1, 0
    JNE kputdec_digit
kputdec_out:
    POP r3
    SB r3, [r5]
    ADDI r4, r4, -1
    CMPI r4, 0
    JNE kputdec_out
    RET

; ------------------------------------------------------------
; Datos del kernel
; ------------------------------------------------------------
cur_pcb:    .word 0
free_head:  .word 0
ticks:      .word 0
fs_total:   .word 0
fs_entries: .word 0           ; entradas del directorio de este disco
fs_meta:    .word 0           ; sectores de tabla, directorio y fechas
fs_data:    .word 0           ; primer sector de datos
fs_dates:   .word 0           ; 1 si el disco guarda fechas (formato 3)
fs_dirty:   .word 0           ; 1 si la tabla cambio en memoria y falta escribirla
cur_uid:    .word 0           ; el usuario de la llamada en curso (0 mientras arranca)
pw_blocked: .word 0           ; path_walk: 1 si la ruta salia de una carpeta en la que el usuario no puede estar
pw_lenient: .word 0           ; 1 mientras se busca un programa a lanzar: eso no corta el recorrido
pw_hops:    .word 0           ; enlaces por ruta seguidos en esta llamada
pw_start:   .word -1          ; path_walk: la carpeta de la que sale la proxima vez (-1: la actual)
path_empty: .word 0
grp_table:  .space 8          ; el grupo de cada usuario (0 = ninguno), como esta en el superbloque
spawn_lent: .word -1          ; el dueno del programa que se esta lanzando si esta prestado, o -1
sym_src:    .word 0           ; SYS_SYMLINK: el texto del destino, en el proceso
sym_slot:   .word 0           ; y la entrada libre que encontro
spawn_blocked: .word 0
spawn_name: .space 24
rm_mine:    .word 0           ; SYS_RMTREE: 1 si la carpeta que se borra es del que la borra

name_idle:  .asciz "idle"
name_sh:    .asciz "sh"
str_empty:  .byte 0

str_banner:     .asciz "PampaOS 0.7 - kernel P32\n"
str_nodisk:     .asciz "No hay un disco PFS valido. Sistema detenido.\n"
str_noboot:     .asciz "No se pudo cargar idle o sh desde el disco. Sistema detenido.\n"
str_nl:         .asciz "\n"
str_ctrlc:      .asciz "^C\n"
str_fault1:     .asciz "\n[kernel] proceso "
str_fault2:     .asciz " ("
str_fault3:     .asciz ") terminado: "
str_illegal:    .asciz "instruccion ilegal\n"
str_memory:     .asciz "acceso a memoria fuera de su region\n"
str_divzero:    .asciz "division por cero\n"
str_ps_head:    .asciz "  PID  ESTADO      PROGRAMA\n"
str_ps_pad:     .asciz "  "
str_ps_running: .asciz "    ejecutando  "
str_ps_ready:   .asciz "    listo       "
str_ps_blocked: .asciz "    bloqueado   "

    .align 4
gfx_owner:  .word 0           ; PCB del proceso dueno de la pantalla, o 0
pad_owner:  .word 0           ; PCB del proceso que tiene el mando, o 0
spr_s:      .word 0, 0, 0, 0  ; sys_sprite: escala, datos, columna, fila
screen_surface:
    .word FB_ADDR, SCREEN_W, SCREEN_H, SCREEN_W
.include "os/lib/font.inc"
    .align 4
textbuf:    .space TEXT_MAX
zcount:     .word 0           ; ventanas abiertas
zorder:     .space NWIN*4     ; las ventanas de abajo hacia arriba
wm_full:    .word 0           ; hay que rearmar la pantalla entera
wm_wait:    .word 0           ; tics que faltan para poder redibujar
wm_btn:     .word 0           ; boton izquierdo en el tic anterior
wm_drag:    .word 0           ; ventana que se esta arrastrando, o 0
wm_dx:      .word 0           ; donde la agarro el raton
wm_dy:      .word 0
wm_focus:   .word 0           ; ventana que tiene el teclado, o 0 (la terminal)
spio_in:    .word 0, 0        ; tuberias de entrada y salida del proceso que se esta creando
pipe_table: .space NPIPE*PI_SIZE
net_next:   .word 127         ; ultimo puerto que eligio el kernel
net_buf:    .space 256        ; la trama que entra o sale
net_ports:  .space NPORT*N_SIZE
win_table:  .space NWIN*W_SIZE
namebuf:    .space 24
rm_mark:    .space DIR_MAX*SEC_ENTRIES   ; sys_rmtree: las entradas que se van
lk_parent:  .word 0           ; carpeta donde busca fs_lookup (0 la raiz)
path_slash: .word 0           ; la ultima ruta recorrida tenia alguna barra
pathbuf:    .space PATH_MAX
argbuf:     .space ARG_MAX
envname:    .space 32         ; el nombre que busca getenv
env_table:  .space NPROC*ENV_SIZE
ftable:     .space NFILES*F_SIZE
proc_table: .space NPROC*P_SIZE
kstack:     .space 1024
kstack_top:
secbuf:     .space SECTOR
lnkbuf:     .space SECTOR     ; el destino de un enlace por ruta
pathtmp:    .space PATH_MAX+4
fat_cache:  .space FAT_SECTORS*SECTOR     ; el directorio va pegado a la tabla,
dir_cache:  .space DIR_MAX*SECTOR         ; igual que en el disco
date_cache: .space SECTOR                 ; y las fechas pegadas al directorio (formato 3)
kernel_end:
