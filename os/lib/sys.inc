; Números de llamada al sistema de PampaOS.
; El número va en r0, los argumentos en r1 y r2, y el resultado vuelve en r0.
.equ SYS_EXIT, 0      ; termina el proceso
.equ SYS_PUTC, 1      ; r1 = carácter a mostrar
.equ SYS_GETC, 2      ; devuelve una tecla (espera si no hay)
.equ SYS_YIELD, 3     ; cede el procesador
.equ SYS_GETPID, 4    ; devuelve el identificador del proceso
.equ SYS_SPAWN, 5     ; r1 = nombre del programa; devuelve el pid o -1
.equ SYS_PUTS, 6      ; r1 = texto terminado en 0
.equ SYS_WAIT, 7      ; r1 = pid; espera a que termine
.equ SYS_KILL, 8      ; r1 = pid; devuelve 0 o -1
.equ SYS_PS, 9        ; muestra la tabla de procesos
.equ SYS_MEMFREE, 10  ; devuelve los bytes libres del montículo del kernel
.equ SYS_TICKS, 11    ; devuelve los tics del temporizador desde el arranque
