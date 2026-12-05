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

.equ RAM_TOP,   0x400000      ; 4 MB de memoria fisica
.equ QUANTUM,   20000         ; ciclos de CPU por turno
.equ NPROC,     8             ; maximo de procesos
.equ PROC_MEM,  0x4000        ; memoria de cada proceso (16 KB)
.equ PROG_MAX,  0x3000        ; tamano maximo de un programa (24 sectores)
.equ ARG_MAX,   64            ; argumentos de un programa, con el 0 final

; Bloque de control de proceso (PCB)
.equ P_STATE,   0
.equ P_REGS,    4             ; r0..r15
.equ P_PC,      68
.equ P_STATUS,  72
.equ P_BASE,    76
.equ P_LIMIT,   80
.equ P_NAME,    84            ; nombre del programa, 20 bytes
.equ P_SIZE,    112

.equ ST_FREE,    0
.equ ST_READY,   1
.equ ST_BLOCKED, 2

.equ CAUSE_SYSCALL, 1
.equ CAUSE_TIMER,   2
.equ CAUSE_KBD,     3
.equ CAUSE_ILLEGAL, 4
.equ CAUSE_MEMORY,  5

; Sistema de archivos PFS (el formato esta descripto en src/pfs.js)
.equ SECTOR,       512
.equ FS_MAGIC,     0x31534650
.equ FS_VERSION,   1
.equ FAT_START,    1
.equ FAT_SECTORS,  16
.equ DIR_SECTORS,  4
.equ DATA_START,   21
.equ DIR_ENTRIES,  64
.equ MAX_SECTORS,  2048
.equ NAME_MAX,     20         ; con el 0 final

; Entrada de directorio
.equ D_SIZE,    20
.equ D_FIRST,   24
.equ D_USED,    28
.equ D_ENTRY,   32

; Tabla de archivos abiertos
.equ NFILES,    8
.equ F_USED,    0
.equ F_OWNER,   4             ; PCB del proceso que lo abrio
.equ F_ENTRY,   8             ; su entrada de directorio
.equ F_POS,     12
.equ F_MODE,    16            ; 0 lectura, 1 escritura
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

; spawn: r1 = nombre del programa, r2 = argumentos (o 0)
sys_spawn:
    MOV r9, r2
    CALL get_name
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
    LI r1, namebuf
    LI r2, argbuf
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
; Llamadas de archivos
; ------------------------------------------------------------

; open: r1 = nombre, r2 = modo (0 leer, 1 escribir desde cero) -> descriptor
sys_open:
    MOV r12, r2
    CMPI r12, 2
    JGEU sys_err
    CALL get_name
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
    CMPI r12, 1
    JEQ open_write
    CMPI r10, 0
    JEQ sys_err
    JMP open_fill
open_write:
    CMPI r10, 0
    JEQ open_create
    MOV r1, r10               ; no se pisa un archivo que alguien tiene abierto
    CALL entry_open
    CMPI r0, 0
    JNE sys_err
    LW r1, [r10+D_FIRST]
    CALL fs_free_chain
    JMP open_reset
open_create:
    LI r10, dir_cache
    LI r5, DIR_ENTRIES
open_dir:
    LW r6, [r10+D_USED]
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
open_reset:
    LI r3, 0
    SW r3, [r10+D_SIZE]
    SW r3, [r10+D_FIRST]
    CALL fs_flush
open_fill:
    LI r3, 1
    SW r3, [r9+F_USED]
    SW r8, [r9+F_OWNER]
    SW r10, [r9+F_ENTRY]
    SW r12, [r9+F_MODE]
    LI r3, 0
    SW r3, [r9+F_POS]
    SW r3, [r9+F_SECTOR]
    LI r1, ftable
    SUB r0, r9, r1
    LI r1, F_SIZE
    DIV r0, r0, r1
    JMP sys_ret

; read: r1 = descriptor, r2 = bufer, r3 = bytes -> bytes leidos (0 = fin)
sys_read:
    CALL fd_slot
    CMPI r0, 0
    JEQ sys_err
    MOV r9, r0
    LW r4, [r9+F_MODE]
    CMPI r4, 0
    JNE sys_err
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
    CMPI r6, 0
    JNE read_load
    CMPI r4, 0                ; empieza un sector: el primero o el siguiente
    JNE read_advance
    LW r1, [r10+D_FIRST]
    JMP read_set
read_advance:
    LW r1, [r9+F_SECTOR]
    CALL fat_get
    MOV r1, r0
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
; Si devuelve menos de lo pedido, el disco se lleno.
sys_write:
    CALL fd_slot
    CMPI r0, 0
    JEQ sys_err
    MOV r9, r0
    LW r4, [r9+F_MODE]
    CMPI r4, 1
    JNE sys_err
    CALL ubuf_check
    CMPI r0, 0
    JEQ sys_err
    MOV r11, r0               ; r11 = origen
    MOV r12, r3               ; r12 = bytes que faltan
    LW r10, [r9+F_ENTRY]
    LI r13, 0                 ; r13 = bytes escritos
write_sector:
    CMPI r12, 0
    JEQ write_done
    LW r4, [r9+F_POS]
    LI r5, SECTOR-1
    AND r6, r4, r5
    CMPI r6, 0
    JNE write_reload
    CALL fs_alloc             ; empieza un sector nuevo
    CMPI r0, 0
    JEQ write_done            ; disco lleno
    LW r4, [r9+F_POS]
    CMPI r4, 0
    JNE write_link
    SW r0, [r10+D_FIRST]
    JMP write_linked
write_link:
    LW r5, [r9+F_SECTOR]      ; el anterior apunta al nuevo
    ADD r5, r5, r5
    ADD r5, r5, r5
    LI r6, fat_cache
    ADD r5, r5, r6
    SW r0, [r5]
write_linked:
    SW r0, [r9+F_SECTOR]
    LI r1, secbuf
    LI r2, SECTOR
    CALL memzero
    JMP write_copy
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
    LW r4, [r9+F_POS]
    SW r4, [r10+D_SIZE]
    CALL fs_flush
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
    CALL get_name
    CMPI r0, 0
    JNE sys_err
    LI r1, namebuf
    CALL fs_lookup
    MOV r10, r0
    CMPI r10, 0
    JEQ sys_err
    MOV r1, r10
    CALL entry_open
    CMPI r0, 0
    JNE sys_err
    LW r1, [r10+D_FIRST]
    CALL fs_free_chain
    MOV r1, r10
    LI r2, D_ENTRY
    CALL memzero
    CALL fs_flush
    JMP sys_ok

; readdir: r1 = indice, r2 = bufer de 24 bytes (nombre[20] y tamano).
; Devuelve 1 si la entrada esta en uso, 0 si esta vacia, -1 si no hay mas.
sys_readdir:
    CMPI r1, DIR_ENTRIES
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
    LW r5, [r4+D_USED]
    CMPI r5, 1
    JNE sys_ok
    LI r5, 24
readdir_copy:
    LB r6, [r4]
    SB r6, [r0]
    ADDI r4, r4, 1
    ADDI r0, r0, 1
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE readdir_copy
    LI r0, 1
    JMP sys_ret

; diskfree: devuelve la cantidad de sectores libres
sys_diskfree:
    LI r0, 0
    LI r1, DATA_START
    LI r2, fs_total
    LW r2, [r2]
    LI r3, fat_cache+DATA_START*4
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

; get_name: copia el nombre de archivo en r1 a namebuf.
; Devuelve 0, o -1 si esta vacio, es muy largo o es un puntero invalido.
get_name:
    LI r2, namebuf
    LI r3, NAME_MAX
    CALL copy_user_str
    CMPI r0, 0
    JNE get_name_done
    LI r2, namebuf
    LB r2, [r2]
    CMPI r2, 0
    JNE get_name_done
    LI r0, -1
get_name_done:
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
    LW r3, [r2+4]
    CMPI r3, FS_VERSION
    JNE fs_mount_bad
    LW r3, [r2+8]             ; total de sectores
    CMPI r3, DATA_START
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
    LI r3, FAT_SECTORS+DIR_SECTORS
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
    LI r3, FAT_SECTORS+DIR_SECTORS
    JMP disk_write_range

; fs_lookup: r1 = nombre -> r0 = entrada de directorio, o 0
fs_lookup:
    MOV r7, r1
    LI r5, dir_cache
    LI r6, DIR_ENTRIES
fs_lookup_loop:
    LW r2, [r5+D_USED]
    CMPI r2, 1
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
    CMPI r1, DATA_START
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
    LI r1, DATA_START
    LI r2, fs_total
    LW r2, [r2]
    LI r3, fat_cache+DATA_START*4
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

; fs_free_chain: r1 = primer sector. Libera la cadena; se detiene ante un
; enlace invalido y nunca da mas pasos que sectores tiene el disco.
fs_free_chain:
    MOV r6, r1
    LI r5, MAX_SECTORS
fs_free_loop:
    CMPI r5, 0
    JEQ fs_free_done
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
    CMPI r0, 0
    JEQ spawn_fail
    MOV r9, r0                ; r9 = entrada de directorio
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
    LW r7, [r9+D_FIRST]       ; r7 = sector actual
    MOV r5, r11               ; r5 = destino
spawn_load:
    CMPI r6, 0
    JEQ spawn_init
    MOV r1, r7
    CALL sector_ok
    CMPI r0, 0
    JEQ spawn_load_bad
    MOV r1, r7
    MOV r2, r5
    CALL disk_read
    CMPI r0, 0
    JNE spawn_load_bad
    MOV r1, r7
    CALL fat_get
    MOV r7, r0
    ADDI r5, r5, SECTOR
    ADDI r6, r6, -1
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

name_idle:  .asciz "idle"
name_sh:    .asciz "sh"
str_empty:  .byte 0

str_banner:     .asciz "PampaOS 0.2 - kernel P32\n"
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
namebuf:    .space 24
argbuf:     .space ARG_MAX
ftable:     .space NFILES*F_SIZE
proc_table: .space NPROC*P_SIZE
kstack:     .space 1024
kstack_top:
secbuf:     .space SECTOR
fat_cache:  .space FAT_SECTORS*SECTOR     ; el directorio va pegado a la tabla,
dir_cache:  .space DIR_SECTORS*SECTOR     ; igual que en el disco
kernel_end:
