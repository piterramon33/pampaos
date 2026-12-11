; ============================================================
; Hipervisor de PampaOS para el procesador P32
;
; Corre en la maquina de verdad, en modo kernel, en lugar del kernel. Adentro
; corren varios invitados: cada uno es una maquina P32 completa, con su
; memoria, su disco, su teclado y su consola, y cree que esta sola.
;
; Como funciona:
; - Cada invitado tiene un tramo de 4 MB de la memoria real. Su kernel corre
;   en modo USUARIO de la maquina real, con base = su tramo y limit = 4 MB:
;   ve su memoria desde la direccion 0 y no puede tocar nada mas.
; - Todo lo que un kernel hace y un programa no puede (MFC, MTC, IRET, HALT,
;   tocar un dispositivo) provoca una falla que cae aca. El hipervisor mira
;   que instruccion era, hace lo mismo sobre la maquina de mentira de ese
;   invitado (su bloque VCPU) y lo deja seguir en la instruccion siguiente.
; - Cuando el kernel invitado pasa a uno de sus procesos, el hipervisor
;   compone las dos traducciones: base real = tramo + base del invitado.
; - Las llamadas al sistema y las fallas de esos procesos caen aca primero y
;   se le entregan al kernel invitado como si la maquina se las diera.
; - El temporizador reparte el procesador entre los invitados, un turno cada
;   uno. Un invitado que hace WFI (no tiene nada que hacer) cede el turno.
;
; Convencion interna: r8 = VCPU del invitado en curso; r0-r7 se pisan en
; cualquier llamada.
; ============================================================

.equ CONSOLE,     0xFFFF0000
.equ KBD_DATA,    0xFFFF0004
.equ KBD_PEEK,    0xFFFF0008
.equ TIMER,       0xFFFF0010
.equ CLOCK,       0xFFFF0014
.equ DATE,        0xFFFF0018
.equ DISK_SECTOR, 0xFFFF0020
.equ DISK_ADDR,   0xFFFF0024
.equ DISK_CMD,    0xFFFF0028
.equ DISK_STATUS, 0xFFFF002C
.equ DISK_SIZE,   0xFFFF0030
.equ VIDEO_MODE,  0xFFFF0040
.equ VIDEO_ADDR,  0xFFFF0044
.equ VIDEO_SYNC,  0xFFFF0048
.equ MOUSE_X,     0xFFFF0050
.equ MOUSE_Y,     0xFFFF0054
.equ MOUSE_BTN,   0xFFFF0058
.equ PAD,         0xFFFF005C
.equ MMIO_BASE,   0xFFFF0000

.equ NG,          2           ; invitados
.equ GMEM,        0x400000    ; memoria de cada uno (4 MB)
.equ GDISK,       2048        ; sectores de disco de cada uno (1 MB)
.equ FB_MAX,      0x3F0600    ; GMEM menos una pantalla (64000 bytes)
.equ SECT_MAX,    0x3FFE00    ; GMEM menos un sector
.equ HV_QUANTUM,  20000       ; ciclos por turno
.equ SWITCH_KEY,  29          ; la tecla que pasa el teclado al otro invitado
.equ NKEYS,       256         ; teclas en espera por invitado
.equ OBUF,        2048        ; letras que se le guardan a un invitado que no se ve

.equ CAUSE_SYSCALL, 1
.equ CAUSE_TIMER,   2
.equ CAUSE_KBD,     3
.equ CAUSE_ILLEGAL, 4
.equ CAUSE_MEMORY,  5
.equ CAUSE_DIVZERO, 6

.equ OP_HALT, 0
.equ OP_LW,   16
.equ OP_SW,   17
.equ OP_LB,   18
.equ OP_SB,   19
.equ OP_IRET, 38
.equ OP_MFC,  39
.equ OP_MTC,  40
.equ OP_WFI,  41

; La maquina de mentira de un invitado.
.equ V_REGS,    0             ; r0..r15
.equ V_PC,      64
.equ V_CR,      68            ; sus 16 registros de control, en el orden del procesador
.equ V_STATUS,  68            ; bits 0 y 1 (interrupciones, modo usuario) y banderas
.equ V_ESTATUS, 72
.equ V_EPC,     76
.equ V_CAUSE,   80
.equ V_IVT,     84
.equ V_BASE,    88
.equ V_LIMIT,   92
.equ V_BADADDR, 104
.equ V_PEND,    132           ; interrupciones por entregar: bit 0 temporizador, bit 1 teclado
.equ V_STATE,   136
.equ V_MEMBASE, 140           ; donde empieza su tramo de memoria real
.equ V_TIMER,   144           ; el periodo que le puso a su temporizador
.equ V_DSECT,   148           ; sus registros del disco
.equ V_DADDR,   152
.equ V_DSTAT,   156
.equ V_VMODE,   160           ; y de la pantalla
.equ V_VADDR,   164
.equ V_VSYNC,   168
.equ V_KHEAD,   172           ; cola de teclas
.equ V_KCOUNT,  176
.equ V_KEYS,    180           ; NKEYS bytes
.equ V_OHEAD,   436           ; lo que escribio mientras no se lo veia
.equ V_OCOUNT,  440
.equ V_OBUF,    444           ; OBUF bytes
.equ V_DISK0,   2492          ; primer sector real de su disco
.equ V_INDEX,   2496
.equ V_SIZE,    2500

.equ ST_RUN,  0
.equ ST_WAIT, 1               ; hizo WFI: espera una interrupcion
.equ ST_DEAD, 2

; ------------------------------------------------------------
; Arranque. Quien carga la maquina deja la imagen de cada invitado al
; principio de su tramo de memoria.
; ------------------------------------------------------------
_start:
    LI sp, hstack_top
    LI r1, hv_trap
    MTC ivt, r1
    LI r8, vcpus
    LI r9, 0
init_loop:
    SW r9, [r8+V_INDEX]
    ADDI r1, r9, 1
    LI r2, GMEM
    MUL r1, r1, r2
    SW r1, [r8+V_MEMBASE]
    LI r2, GDISK
    MUL r1, r9, r2
    SW r1, [r8+V_DISK0]
    ADDI r8, r8, V_SIZE
    ADDI r9, r9, 1
    CMPI r9, NG
    JLT init_loop
    LI r1, str_banner
    CALL hputs
    LI r1, TIMER
    LI r2, HV_QUANTUM
    SW r2, [r1]
    LI r1, last_idx           ; el primero en correr es el invitado 1
    LI r2, NG
    ADDI r2, r2, -1
    SW r2, [r1]
    JMP hv_schedule

; ------------------------------------------------------------
; Entrada de trampas. Llega aca todo: lo que hace el invitado y las
; interrupciones de la maquina real.
; ------------------------------------------------------------
hv_trap:
    MTC s0, r1
    MTC s1, r2
    MFC r1, estatus
    LI r2, 2
    AND r1, r1, r2
    CMPI r1, 0
    JEQ hv_from_idle          ; no venia de un invitado: el hipervisor estaba esperando
    LI r1, cur
    LW r1, [r1]
    SW r0,  [r1+0]
    MFC r0, s0
    SW r0,  [r1+4]
    MFC r0, s1
    SW r0,  [r1+8]
    SW r3,  [r1+12]
    SW r4,  [r1+16]
    SW r5,  [r1+20]
    SW r6,  [r1+24]
    SW r7,  [r1+28]
    SW r8,  [r1+32]
    SW r9,  [r1+36]
    SW r10, [r1+40]
    SW r11, [r1+44]
    SW r12, [r1+48]
    SW r13, [r1+52]
    SW r14, [r1+56]
    SW r15, [r1+60]
    MFC r2, epc
    SW r2, [r1+V_PC]
    ; Del status real solo le corresponden las banderas; los bits de modo y
    ; de interrupciones del invitado son los de su maquina de mentira.
    MFC r2, estatus
    LI r3, 0x700
    AND r2, r2, r3
    LW r4, [r1+V_STATUS]
    LI r3, 3
    AND r4, r4, r3
    OR r2, r2, r4
    SW r2, [r1+V_STATUS]
    MOV r8, r1
hv_from_idle:
    LI sp, hstack_top
    MFC r2, cause
    MFC r13, badaddr
    CMPI r2, CAUSE_TIMER
    JEQ hv_timer
    CMPI r2, CAUSE_KBD
    JEQ hv_kbd
    CMPI r2, CAUSE_SYSCALL
    JEQ hv_syscall
    CMPI r2, CAUSE_ILLEGAL
    JEQ hv_illegal
    CMPI r2, CAUSE_MEMORY
    JEQ hv_memory
    CMPI r2, CAUSE_DIVZERO
    JEQ hv_divzero
    JMP hv_back               ; la placa de red: los invitados no tienen

; Sigue con el invitado que estaba corriendo, si puede seguir.
hv_back:
    LI r1, cur
    LW r8, [r1]
    CMPI r8, 0
    JEQ hv_schedule
    LW r1, [r8+V_STATE]
    CMPI r1, ST_RUN
    JEQ hv_resume
    JMP hv_schedule

; ------------------------------------------------------------
; Planificador: un turno para cada invitado que tenga algo que hacer.
; ------------------------------------------------------------
hv_schedule:
    LI r1, last_idx
    LW r9, [r1]
    LI r10, NG
sch_next:
    ADDI r9, r9, 1
    CMPI r9, NG
    JLT sch_look
    LI r9, 0
sch_look:
    LI r1, V_SIZE
    MUL r8, r9, r1
    LI r1, vcpus
    ADD r8, r8, r1
    LW r2, [r8+V_STATE]
    CMPI r2, ST_RUN
    JEQ sch_take
    CMPI r2, ST_WAIT
    JNE sch_skip
    CALL hv_deliverable       ; esperaba, y le llego una interrupcion?
    CMPI r0, 0
    JEQ sch_skip
    LI r2, ST_RUN
    SW r2, [r8+V_STATE]
sch_take:
    LI r1, last_idx
    SW r9, [r1]
    LI r1, cur
    SW r8, [r1]
    JMP hv_resume
sch_skip:
    ADDI r10, r10, -1
    CMPI r10, 0
    JGT sch_next
    ; Nadie tiene nada que hacer: el procesador real espera tambien.
    LI r1, cur
    LI r2, 0
    SW r2, [r1]
    LI sp, hstack_top
    LI r1, 1
    MTC status, r1
hv_idle:
    WFI
    JMP hv_idle

; r0 = 1 si el invitado r8 tiene una interrupcion pendiente y las acepta.
hv_deliverable:
    LI r0, 0
    LW r1, [r8+V_PEND]
    CMPI r1, 0
    JEQ del_ret
    LW r1, [r8+V_STATUS]
    LI r2, 1
    AND r0, r1, r2
del_ret:
    RET

; ------------------------------------------------------------
; Vuelve al invitado r8. Antes, si tiene una interrupcion pendiente y las
; acepta, se la entrega.
; ------------------------------------------------------------
hv_resume:
    CALL hv_deliverable
    CMPI r0, 0
    JEQ res_go
    LW r1, [r8+V_PEND]
    LI r2, 1
    AND r3, r1, r2
    CMPI r3, 0
    JEQ res_kbd
    LI r2, 2
    AND r1, r1, r2
    SW r1, [r8+V_PEND]
    LI r1, CAUSE_TIMER
    JMP res_inject
res_kbd:
    LI r1, 0
    SW r1, [r8+V_PEND]
    LI r1, CAUSE_KBD
res_inject:
    CALL hv_reflect
res_go:
    CALL hv_window
    MTC base, r4
    MTC limit, r5
    LW r1, [r8+V_PC]
    MTC epc, r1
    ; El invitado corre siempre en modo usuario real, con interrupciones y
    ; con WFI atrapado; de lo suyo solo pasan las banderas.
    LW r1, [r8+V_STATUS]
    LI r2, 0x700
    AND r1, r1, r2
    ADDI r1, r1, 7
    MTC estatus, r1
    LW r0,  [r8+0]
    LW r1,  [r8+4]
    LW r2,  [r8+8]
    LW r3,  [r8+12]
    LW r4,  [r8+16]
    LW r5,  [r8+20]
    LW r6,  [r8+24]
    LW r7,  [r8+28]
    LW r9,  [r8+36]
    LW r10, [r8+40]
    LW r11, [r8+44]
    LW r12, [r8+48]
    LW r13, [r8+52]
    LW r14, [r8+56]
    LW r15, [r8+60]
    LW r8,  [r8+32]
    IRET

; La ventana de memoria real que le toca al invitado r8 ahora mismo:
; r4 = base, r5 = tamano. En su modo kernel es su tramo entero. En su modo
; usuario es lo que pidio su kernel, recortado para que no salga del tramo.
hv_window:
    LW r4, [r8+V_MEMBASE]
    LI r5, GMEM
    LW r1, [r8+V_STATUS]
    LI r2, 2
    AND r1, r1, r2
    CMPI r1, 0
    JEQ win_ret
    LW r2, [r8+V_BASE]
    LW r3, [r8+V_LIMIT]
    CMP r2, r5
    JGEU win_none
    SUB r5, r5, r2            ; lo que queda del tramo desde su base
    CMP r3, r5
    JGEU win_base
    MOV r5, r3
win_base:
    ADD r4, r4, r2
    RET
win_none:
    LI r5, 0
win_ret:
    RET

; Le entrega al invitado r8 una trampa de causa r1, como haria el procesador:
; guarda status y pc, pasa a su modo kernel sin interrupciones y salta a su
; manejador.
hv_reflect:
    LW r2, [r8+V_STATUS]
    SW r2, [r8+V_ESTATUS]
    LW r3, [r8+V_PC]
    SW r3, [r8+V_EPC]
    SW r1, [r8+V_CAUSE]
    LI r3, -4
    AND r2, r2, r3
    SW r2, [r8+V_STATUS]
    LW r3, [r8+V_IVT]
    SW r3, [r8+V_PC]
    RET

; Lee la instruccion en la que esta el invitado r8.
; r1 = 1 y r0 = la palabra, o r1 = 0 si su pc no cae en su memoria.
hv_fetch:
    CALL hv_window
    LW r1, [r8+V_PC]
    LI r2, 3
    AND r2, r1, r2
    CMPI r2, 0
    JNE fetch_bad
    CMPI r5, 4
    JLTU fetch_bad
    ADDI r2, r5, -4
    CMP r2, r1
    JLTU fetch_bad
    ADD r4, r4, r1
    LW r0, [r4]
    LI r1, 1
    RET
fetch_bad:
    LI r1, 0
    RET

; r0 = 2 si el invitado r8 esta en su modo usuario, 0 si en su modo kernel.
hv_vuser:
    LW r0, [r8+V_STATUS]
    LI r1, 2
    AND r0, r0, r1
    RET

; ------------------------------------------------------------
; Interrupciones de la maquina real
; ------------------------------------------------------------

; El temporizador: le toca a todos los invitados que lo hayan encendido, y
; el turno pasa al siguiente.
hv_timer:
    LI r9, vcpus
    LI r10, NG
tim_loop:
    LW r1, [r9+V_TIMER]
    CMPI r1, 0
    JEQ tim_next
    LW r1, [r9+V_PEND]
    LI r2, 1
    OR r1, r1, r2
    SW r1, [r9+V_PEND]
tim_next:
    ADDI r9, r9, V_SIZE
    ADDI r10, r10, -1
    CMPI r10, 0
    JGT tim_loop
    JMP hv_schedule

; El teclado: las teclas son para el invitado que se esta viendo. Una tecla
; especial pasa a ver el otro.
hv_kbd:
    LI r1, KBD_DATA
    LW r2, [r1]
    CMPI r2, -1
    JEQ hv_back
    CMPI r2, SWITCH_KEY
    JNE kbd_put
    CALL hv_switch
    JMP hv_kbd
kbd_put:
    CALL hv_focus             ; r9 = VCPU del que se ve
    LW r3, [r9+V_KCOUNT]
    CMPI r3, NKEYS
    JGE hv_kbd                ; cola llena: la tecla se pierde, como en la maquina real
    LW r4, [r9+V_KHEAD]
    CMPI r2, 3
    JNE kbd_tail
    ADDI r4, r4, -1           ; Ctrl+C pasa adelante de todo
    LI r5, 255
    AND r4, r4, r5
    SW r4, [r9+V_KHEAD]
    JMP kbd_store
kbd_tail:
    ADD r4, r4, r3
    LI r5, 255
    AND r4, r4, r5
kbd_store:
    ADD r4, r4, r9
    SB r2, [r4+V_KEYS]
    ADDI r3, r3, 1
    SW r3, [r9+V_KCOUNT]
    LW r1, [r9+V_PEND]
    LI r2, 2
    OR r1, r1, r2
    SW r1, [r9+V_PEND]
    JMP hv_kbd

; r9 = VCPU del invitado que se esta viendo.
hv_focus:
    LI r9, focus
    LW r9, [r9]
    LI r1, V_SIZE
    MUL r9, r9, r1
    LI r1, vcpus
    ADD r9, r9, r1
    RET

; Pasa a ver el invitado siguiente: muestra lo que escribio mientras no se
; lo veia y le da la pantalla.
hv_switch:
    LI r1, focus
    LW r2, [r1]
    ADDI r2, r2, 1
    CMPI r2, NG
    JLT sw_set
    LI r2, 0
sw_set:
    SW r2, [r1]
    PUSH r2
    LI r1, str_switch
    CALL hputs
    POP r2
    ADDI r1, r2, 49           ; '1' + indice
    LI r3, CONSOLE
    SW r1, [r3]
    LI r1, str_close
    CALL hputs
    CALL hv_focus
    LI r3, CONSOLE
sw_flush:
    LW r1, [r9+V_OCOUNT]
    CMPI r1, 0
    JEQ sw_video
    ADDI r1, r1, -1
    SW r1, [r9+V_OCOUNT]
    LW r2, [r9+V_OHEAD]
    ADD r4, r9, r2
    LB r5, [r4+V_OBUF]
    SW r5, [r3]
    ADDI r2, r2, 1
    LI r4, 2047
    AND r2, r2, r4
    SW r2, [r9+V_OHEAD]
    JMP sw_flush
sw_video:
    CALL hv_video
    RET

; Pone en la pantalla real lo que el invitado r9 (el que se ve) tiene en la suya.
hv_video:
    LI r1, VIDEO_SYNC
    LI r2, 0
    SW r2, [r1]
    LW r2, [r9+V_VMODE]
    CMPI r2, 1
    JNE vid_off
    LW r3, [r9+V_VADDR]
    LI r4, FB_MAX
    CMP r4, r3
    JLTU vid_off              ; la imagen se saldria de su memoria
    LW r4, [r9+V_MEMBASE]
    ADD r3, r3, r4
    LI r1, VIDEO_ADDR
    SW r3, [r1]
    LI r1, VIDEO_MODE
    LI r2, 1
    SW r2, [r1]
    LW r2, [r9+V_VSYNC]
    CMPI r2, 1
    JNE vid_ret
    LI r1, VIDEO_SYNC
    SW r2, [r1]
vid_ret:
    RET
vid_off:
    LI r1, VIDEO_MODE
    LI r2, 0
    SW r2, [r1]
    RET

; ------------------------------------------------------------
; Trampas del invitado
; ------------------------------------------------------------

; Una llamada al sistema: es para su kernel.
hv_syscall:
    LI r1, CAUSE_SYSCALL
    CALL hv_reflect
    JMP hv_resume

; Una division por cero. La de un proceso es asunto de su kernel; la de un
; kernel es el fin de esa maquina.
hv_divzero:
    CALL hv_vuser
    CMPI r0, 0
    JEQ panic_div
    SW r13, [r8+V_BADADDR]
    LI r1, CAUSE_DIVZERO
    CALL hv_reflect
    JMP hv_resume
panic_div:
    LI r1, str_p_div
    JMP hv_panic

; Una instruccion que el modo usuario real no deja hacer. Si el invitado
; estaba en su modo kernel y es una de las privilegiadas, se emula.
hv_illegal:
    CALL hv_fetch
    CMPI r1, 0
    JEQ ill_other
    MOV r12, r0               ; r12 = la instruccion
    LI r2, 24
    SHR r11, r12, r2          ; r11 = codigo de operacion
    CMPI r11, OP_WFI
    JEQ emu_wfi
    CALL hv_vuser
    CMPI r0, 0
    JNE ill_user
    CMPI r11, OP_MFC
    JEQ emu_mfc
    CMPI r11, OP_MTC
    JEQ emu_mtc
    CMPI r11, OP_IRET
    JEQ emu_iret
    CMPI r11, OP_HALT
    JEQ emu_halt
    LI r1, str_p_ill
    JMP hv_panic
ill_other:
    CALL hv_vuser
    CMPI r0, 0
    JNE ill_user
    LI r1, str_p_pc
    JMP hv_panic
ill_user:
    SW r13, [r8+V_BADADDR]
    LI r1, CAUSE_ILLEGAL
    CALL hv_reflect
    JMP hv_resume

; Saca de la instruccion r12 sus dos campos de registro, ya como
; desplazamientos: r6 = 4 * ra, r7 = 4 * rb.
hv_fields:
    LI r1, 20
    SHR r6, r12, r1
    LI r1, 15
    AND r6, r6, r1
    LI r1, 2
    SHL r6, r6, r1
    LI r1, 16
    SHR r7, r12, r1
    LI r1, 15
    AND r7, r7, r1
    LI r1, 2
    SHL r7, r7, r1
    RET

; MFC ra, x: ra = registro de control x del invitado.
emu_mfc:
    CALL hv_fields
    ADD r1, r8, r7
    LW r2, [r1+V_CR]
    ADD r1, r8, r6
    SW r2, [r1]
    JMP emu_next

; MTC x, ra: registro de control x del invitado = ra.
emu_mtc:
    CALL hv_fields
    ADD r1, r8, r6
    LW r2, [r1]
    CMPI r7, 0
    JNE mtc_store
    LI r3, 0x703              ; en status solo existen estos bits
    AND r2, r2, r3
mtc_store:
    ADD r1, r8, r7
    SW r2, [r1+V_CR]
    JMP emu_next

; IRET: vuelve a donde su kernel dejo dicho.
emu_iret:
    LW r1, [r8+V_ESTATUS]
    LI r2, 0x703
    AND r1, r1, r2
    SW r1, [r8+V_STATUS]
    LW r1, [r8+V_EPC]
    SW r1, [r8+V_PC]
    JMP hv_resume

; WFI: no tiene nada que hacer hasta la proxima interrupcion.
emu_wfi:
    LW r1, [r8+V_PC]
    ADDI r1, r1, 4
    SW r1, [r8+V_PC]
    CALL hv_deliverable
    CMPI r0, 0
    JNE hv_resume
    LI r1, ST_WAIT
    SW r1, [r8+V_STATE]
    JMP hv_schedule

emu_halt:
    LI r1, str_p_halt
    JMP hv_panic

emu_next:
    LW r1, [r8+V_PC]
    ADDI r1, r1, 4
    SW r1, [r8+V_PC]
    JMP hv_resume

; Un acceso a memoria que no le corresponde. El de un proceso es asunto de
; su kernel. El de un kernel, si es a la zona de dispositivos, es un pedido
; a un dispositivo y se emula; cualquier otro es el fin de esa maquina.
hv_memory:
    CALL hv_vuser
    CMPI r0, 0
    JEQ mem_kernel
    SW r13, [r8+V_BADADDR]
    LI r1, CAUSE_MEMORY
    CALL hv_reflect
    JMP hv_resume
mem_kernel:
    LI r1, MMIO_BASE
    CMP r13, r1
    JLTU mem_panic
    CALL hv_fetch
    CMPI r1, 0
    JEQ mem_panic
    MOV r12, r0
    CALL hv_fields            ; r6 = 4 * el registro del dato
    LI r2, 24
    SHR r11, r12, r2
    CMPI r11, OP_LW
    JEQ mem_read
    CMPI r11, OP_LB
    JEQ mem_read
    CMPI r11, OP_SW
    JEQ mem_write
    CMPI r11, OP_SB
    JEQ mem_write
mem_panic:
    LI r1, str_p_mem
    JMP hv_panic
mem_read:
    MOV r1, r13
    PUSH r6
    CALL dev_read
    POP r6
    CMPI r11, OP_LB
    JNE mem_rstore
    LI r1, 255
    AND r0, r0, r1
mem_rstore:
    ADD r1, r8, r6
    SW r0, [r1]
    JMP mem_next
mem_write:
    ADD r1, r8, r6
    LW r2, [r1]
    CMPI r11, OP_SB
    JNE mem_wgo
    LI r1, 255
    AND r2, r2, r1
mem_wgo:
    MOV r1, r13
    CALL dev_write
mem_next:
    LW r1, [r8+V_PC]
    ADDI r1, r1, 8            ; estas instrucciones ocupan dos palabras
    SW r1, [r8+V_PC]
    JMP hv_resume

; El invitado r8 hizo algo que en una maquina real la detiene. Se lo da por
; terminado, se avisa por la consola y los demas siguen. r1 = motivo.
hv_panic:
    PUSH r1
    LI r1, ST_DEAD
    SW r1, [r8+V_STATE]
    LI r1, str_dead1
    CALL hputs
    LW r1, [r8+V_INDEX]
    ADDI r1, r1, 49
    LI r2, CONSOLE
    SW r1, [r2]
    LI r1, str_dead2
    CALL hputs
    POP r1
    CALL hputs
    LI r1, str_dead3
    CALL hputs
    LW r1, [r8+V_PC]
    CALL hputhex
    LI r1, str_dead4
    CALL hputs
    MOV r1, r13
    CALL hputhex
    LI r1, str_close
    CALL hputs
    ; Si era el que se veia, la pantalla se apaga.
    LI r1, 0
    SW r1, [r8+V_VMODE]
    CALL hv_focus
    CMP r9, r8
    JNE hv_schedule
    CALL hv_video
    JMP hv_schedule

; ------------------------------------------------------------
; Los dispositivos de mentira
; ------------------------------------------------------------

; r0 = 1 si el invitado r8 es el que se esta viendo.
hv_seen:
    LI r0, focus
    LW r0, [r0]
    LW r1, [r8+V_INDEX]
    CMP r0, r1
    JEQ seen_yes
    LI r0, 0
    RET
seen_yes:
    LI r0, 1
    RET

; Lectura de un registro de dispositivo: r1 = direccion -> r0.
dev_read:
    LI r2, KBD_DATA
    CMP r1, r2
    JEQ rd_kbd
    LI r2, KBD_PEEK
    CMP r1, r2
    JEQ rd_peek
    LI r2, TIMER
    CMP r1, r2
    JEQ rd_timer
    LI r2, CLOCK
    CMP r1, r2
    JEQ rd_real
    LI r2, DATE
    CMP r1, r2
    JEQ rd_real
    LI r2, DISK_STATUS
    CMP r1, r2
    JEQ rd_dstat
    LI r2, DISK_SIZE
    CMP r1, r2
    JEQ rd_dsize
    LI r2, VIDEO_MODE
    CMP r1, r2
    JEQ rd_vmode
    LI r2, VIDEO_ADDR
    CMP r1, r2
    JEQ rd_vaddr
    LI r2, VIDEO_SYNC
    CMP r1, r2
    JEQ rd_vsync
    LI r2, MOUSE_X
    CMP r1, r2
    JEQ rd_input
    LI r2, MOUSE_Y
    CMP r1, r2
    JEQ rd_input
    LI r2, MOUSE_BTN
    CMP r1, r2
    JEQ rd_input
    LI r2, PAD
    CMP r1, r2
    JEQ rd_input
    LI r0, 0                  ; lo demas (la red tambien) lee 0, como un registro que no existe
    RET
rd_kbd:
    LI r0, -1
    LW r2, [r8+V_KCOUNT]
    CMPI r2, 0
    JEQ rd_ret
    ADDI r2, r2, -1
    SW r2, [r8+V_KCOUNT]
    LW r3, [r8+V_KHEAD]
    ADD r4, r8, r3
    LB r0, [r4+V_KEYS]
    ADDI r3, r3, 1
    LI r4, 255
    AND r3, r3, r4
    SW r3, [r8+V_KHEAD]
    RET
rd_peek:
    LI r0, -1
    LW r2, [r8+V_KCOUNT]
    CMPI r2, 0
    JEQ rd_ret
    LW r3, [r8+V_KHEAD]
    ADD r4, r8, r3
    LB r0, [r4+V_KEYS]
    RET
rd_timer:
    LW r0, [r8+V_TIMER]
    RET
rd_dstat:
    LW r0, [r8+V_DSTAT]
    RET
rd_dsize:
    LI r0, GDISK
    RET
rd_vmode:
    LW r0, [r8+V_VMODE]
    RET
rd_vaddr:
    LW r0, [r8+V_VADDR]
    RET
rd_vsync:
    LW r0, [r8+V_VSYNC]
    RET
rd_input:                     ; el raton y el mando son del invitado que se ve
    PUSH r1
    CALL hv_seen
    POP r1
    CMPI r0, 0
    JEQ rd_ret
rd_real:
    LW r0, [r1]
rd_ret:
    RET

; Escritura en un registro de dispositivo: r1 = direccion, r2 = valor.
dev_write:
    LI r3, CONSOLE
    CMP r1, r3
    JEQ wr_console
    LI r3, TIMER
    CMP r1, r3
    JEQ wr_timer
    LI r3, DISK_SECTOR
    CMP r1, r3
    JEQ wr_dsect
    LI r3, DISK_ADDR
    CMP r1, r3
    JEQ wr_daddr
    LI r3, DISK_CMD
    CMP r1, r3
    JEQ wr_dcmd
    LI r3, VIDEO_MODE
    CMP r1, r3
    JEQ wr_vmode
    LI r3, VIDEO_ADDR
    CMP r1, r3
    JEQ wr_vaddr
    LI r3, VIDEO_SYNC
    CMP r1, r3
    JEQ wr_vsync
    RET                       ; lo demas no hace nada
wr_console:
    PUSH r2
    CALL hv_seen
    POP r2
    CMPI r0, 0
    JEQ con_keep
    LI r1, CONSOLE
    SW r2, [r1]
    RET
con_keep:                     ; no se lo ve: se guarda lo ultimo que escribio
    LW r3, [r8+V_OCOUNT]
    LW r4, [r8+V_OHEAD]
    CMPI r3, OBUF
    JLT con_room
    ADDI r4, r4, 1            ; lleno: se pierde la letra mas vieja
    LI r5, 2047
    AND r4, r4, r5
    SW r4, [r8+V_OHEAD]
    ADDI r3, r3, -1
con_room:
    ADD r4, r4, r3
    LI r5, 2047
    AND r4, r4, r5
    ADD r4, r4, r8
    SB r2, [r4+V_OBUF]
    ADDI r3, r3, 1
    SW r3, [r8+V_OCOUNT]
    RET
wr_timer:
    SW r2, [r8+V_TIMER]
    RET
wr_dsect:
    SW r2, [r8+V_DSECT]
    RET
wr_daddr:
    SW r2, [r8+V_DADDR]
    RET
; El disco de un invitado es un tramo del disco real. Antes de pasar el
; pedido se revisa que el sector sea de su tramo y el bufer de su memoria.
wr_dcmd:
    LI r3, 1
    SW r3, [r8+V_DSTAT]
    CMPI r2, 1
    JEQ dcmd_check
    CMPI r2, 2
    JNE wr_ret
dcmd_check:
    LW r3, [r8+V_DSECT]
    LI r4, GDISK
    CMP r3, r4
    JGEU wr_ret
    LW r4, [r8+V_DADDR]
    LI r5, SECT_MAX
    CMP r5, r4
    JLTU wr_ret
    LW r5, [r8+V_DISK0]
    ADD r3, r3, r5
    LI r1, DISK_SECTOR
    SW r3, [r1]
    LW r5, [r8+V_MEMBASE]
    ADD r4, r4, r5
    LI r1, DISK_ADDR
    SW r4, [r1]
    LI r1, DISK_CMD
    SW r2, [r1]
    LI r1, DISK_STATUS
    LW r3, [r1]
    SW r3, [r8+V_DSTAT]
wr_ret:
    RET
wr_vmode:
    LI r3, 0
    CMPI r2, 1
    JNE vmode_set
    LI r3, 1
vmode_set:
    SW r3, [r8+V_VMODE]
    JMP wr_video
wr_vaddr:
    SW r2, [r8+V_VADDR]
    JMP wr_video
wr_vsync:
    LI r3, 0
    CMPI r2, 1
    JNE vsync_set
    LI r3, 1
vsync_set:
    SW r3, [r8+V_VSYNC]
wr_video:
    CALL hv_seen
    CMPI r0, 0
    JEQ wr_ret
    MOV r9, r8
    CALL hv_video
    RET

; ------------------------------------------------------------
; Mensajes del hipervisor (van derecho a la consola real)
; ------------------------------------------------------------
hputs:
    LI r2, CONSOLE
hputs_loop:
    LB r3, [r1]
    CMPI r3, 0
    JEQ hputs_ret
    SW r3, [r2]
    ADDI r1, r1, 1
    JMP hputs_loop
hputs_ret:
    RET

; Escribe r1 con 8 digitos hexadecimales.
hputhex:
    LI r2, CONSOLE
    LI r3, 28
hex_loop:
    SHR r4, r1, r3
    LI r5, 15
    AND r4, r4, r5
    CMPI r4, 10
    JLT hex_digit
    ADDI r4, r4, 39           ; 'a' - '0' - 10
hex_digit:
    ADDI r4, r4, 48
    SW r4, [r2]
    ADDI r3, r3, -4
    CMPI r3, 0
    JGE hex_loop
    RET

str_banner: .asciz "Hipervisor de PampaOS: 2 invitados de 4 MB. Se ve el 1.\n"
str_switch: .asciz "\n[invitado "
str_close:  .asciz "]\n"
str_dead1:  .asciz "\n[el invitado "
str_dead2:  .asciz " se detuvo: "
str_dead3:  .asciz ", pc=0x"
str_dead4:  .asciz " dir=0x"
str_p_halt: .asciz "su kernel paro la maquina (HALT)"
str_p_ill:  .asciz "instruccion invalida en su kernel"
str_p_pc:   .asciz "su kernel salto fuera de su memoria"
str_p_mem:  .asciz "acceso invalido a memoria en su kernel"
str_p_div:  .asciz "division por cero en su kernel"

.align 4
cur:      .word 0             ; VCPU del invitado que esta corriendo, o 0
last_idx: .word 0             ; indice del ultimo que corrio
focus:    .word 0             ; indice del que se esta viendo

hstack:   .space 512
hstack_top:

vcpus:    .space 5000         ; NG * V_SIZE
hiper_end:
