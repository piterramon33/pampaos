; ============================================================
; Kernel de PampaOS para el procesador P32
;
; - Arranca en la direccion 0, en modo kernel y con interrupciones apagadas.
; - Cada proceso vive en su propia region de memoria (registros base/limit):
;   ve su codigo a partir de la direccion 0 y no puede tocar nada mas.
; - Planificador round-robin con desalojo por temporizador.
; - Asignador de memoria first-fit con lista de bloques libres y fusion.
; - El kernel no es reentrante: corre siempre con interrupciones apagadas.
;
; Convencion interna: r0 devuelve, r1-r3 son argumentos, r0-r7 se pueden
; pisar en cualquier llamada y r8-r12 se conservan.
; ============================================================

.include "os/lib/sys.inc"

.equ CONSOLE,   0xFFFF0000
.equ KBD_DATA,  0xFFFF0004
.equ KBD_PEEK,  0xFFFF0008
.equ TIMER,     0xFFFF0010

.equ RAM_TOP,   0x400000      ; 4 MB de memoria fisica
.equ QUANTUM,   20000         ; ciclos de CPU por turno
.equ NPROC,     8             ; maximo de procesos
.equ PROC_MEM,  0x4000        ; memoria de cada proceso (16 KB)

; Bloque de control de proceso (PCB)
.equ P_STATE,   0
.equ P_REGS,    4             ; r0..r15
.equ P_PC,      68
.equ P_STATUS,  72
.equ P_BASE,    76
.equ P_LIMIT,   80
.equ P_NAME,    84
.equ P_SIZE,    96

.equ ST_FREE,    0
.equ ST_READY,   1
.equ ST_BLOCKED, 2

.equ CAUSE_SYSCALL, 1
.equ CAUSE_TIMER,   2
.equ CAUSE_KBD,     3
.equ CAUSE_ILLEGAL, 4
.equ CAUSE_MEMORY,  5

; ------------------------------------------------------------
; Arranque
; ------------------------------------------------------------
_start:
    LI sp, kstack_top
    LI r1, trap
    MTC ivt, r1

    ; El monticulo es un unico bloque libre desde el final del kernel
    ; hasta el final de la memoria. Cabecera de bloque: [tamano, siguiente].
    LI r1, kernel_end
    LI r2, RAM_TOP
    SUB r2, r2, r1
    SW r2, [r1]
    LI r3, 0
    SW r3, [r1+4]
    LI r3, free_head
    SW r1, [r3]

    LI r1, str_banner
    CALL kputs

    LI r1, name_idle          ; queda como pid 0
    CALL spawn_by_name
    LI r1, name_sh            ; queda como pid 1
    CALL spawn_by_name

    LI r1, proc_table
    LI r2, cur_pcb
    SW r1, [r2]
    LI r1, TIMER
    LI r2, QUANTUM
    SW r2, [r1]
    JMP schedule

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
    LI r1, KBD_PEEK
    LW r2, [r1]
    CMPI r2, 3
    JNE kbd_wake
    LI r1, KBD_DATA
    LW r2, [r1]               ; consume el Ctrl+C
    LI r9, proc_table+P_SIZE  ; PCB de la shell (pid 1)
    LW r2, [r9+P_STATE]
    CMPI r2, ST_BLOCKED
    JNE kbd_wake
    LW r2, [r9+P_REGS+0]
    CMPI r2, SYS_WAIT
    JNE kbd_wake
    LW r1, [r9+P_REGS+4]
    CALL pcb_of
    MOV r9, r0
    LW r2, [r9+P_STATE]
    CMPI r2, ST_FREE
    JEQ kbd_wake
    MOV r1, r9
    CALL proc_free
    LI r1, str_ctrlc
    CALL kputs
kbd_wake:
    CALL wake_all
    JMP schedule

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
    LW r1, [r8+P_NAME]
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
    LI r3, CONSOLE
    SB r1, [r3]
    JMP sys_ok

sys_getc:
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

sys_spawn:
    ; El nombre tiene que caber entero dentro de la memoria del proceso.
    LW r5, [r8+P_LIMIT]
    ADDI r5, r5, -16
    CMP r1, r5
    JGEU sys_err
    LW r4, [r8+P_BASE]
    ADD r1, r1, r4
    CALL spawn_by_name
    JMP sys_ret

sys_puts:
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

sys_wait:
    CMPI r1, NPROC
    JGEU sys_err
    CALL pcb_of
    CMP r0, r8
    JEQ sys_err
    LW r3, [r0+P_STATE]
    CMPI r3, ST_FREE
    JEQ sys_ok
    JMP block_retry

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
    LW r1, [r9+P_NAME]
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

; proc_free: r1 = PCB. Devuelve su memoria y libera la entrada.
proc_free:
    PUSH r1
    LW r1, [r1+P_BASE]
    CALL kfree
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

; spawn_by_name: r1 = nombre del programa (direccion fisica).
; Devuelve el pid en r0, o -1 si no existe, no hay lugar o no hay memoria.
spawn_by_name:
    PUSH r8
    PUSH r9
    PUSH r10
    PUSH r11
    MOV r8, r1
    LI r9, prog_table         ; entradas de 12 bytes: nombre, inicio, fin
spawn_find:
    LW r2, [r9]
    CMPI r2, 0
    JEQ spawn_fail
    MOV r1, r8
    CALL strcmp
    CMPI r0, 0
    JEQ spawn_slot
    ADDI r9, r9, 12
    JMP spawn_find
spawn_slot:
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
    LW r1, [r9+4]
    LW r2, [r9+8]
    MOV r3, r11
spawn_copy:
    CMP r1, r2
    JGE spawn_init
    LB r4, [r1]
    SB r4, [r3]
    ADDI r1, r1, 1
    ADDI r3, r3, 1
    JMP spawn_copy
spawn_init:
    SW r11, [r10+P_BASE]
    LI r1, PROC_MEM
    SW r1, [r10+P_LIMIT]
    SW r1, [r10+P_REGS+56]    ; la pila arranca al final de su memoria
    LI r1, 3
    SW r1, [r10+P_STATUS]     ; modo usuario con interrupciones
    LW r1, [r9]
    SW r1, [r10+P_NAME]
    LI r1, ST_READY
    SW r1, [r10+P_STATE]
    MOV r1, r10
    CALL pid_of
    JMP spawn_done
spawn_fail:
    LI r0, -1
spawn_done:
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

name_idle:  .asciz "idle"
name_sh:    .asciz "sh"

str_banner:     .asciz "PampaOS 0.1 - kernel P32\n"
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
proc_table: .space NPROC*P_SIZE
kstack:     .space 1024
kstack_top:
