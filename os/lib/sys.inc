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

; Archivos. Los nombres tienen hasta 19 caracteres; el tercer argumento va en r3.
.equ SYS_OPEN, 12     ; r1 = nombre, r2 = modo (0 leer, 1 escribir desde cero); devuelve un descriptor o -1
.equ SYS_READ, 13     ; r1 = descriptor, r2 = bufer, r3 = bytes; devuelve los leidos (0 = fin) o -1
.equ SYS_WRITE, 14    ; r1 = descriptor, r2 = bufer, r3 = bytes; devuelve los escritos (menos = disco lleno) o -1
.equ SYS_CLOSE, 15    ; r1 = descriptor
.equ SYS_UNLINK, 16   ; r1 = nombre; devuelve 0 o -1
.equ SYS_READDIR, 17  ; r1 = indice, r2 = bufer de 24 bytes (nombre[20], tamano); 1 en uso, 0 vacia, -1 no hay mas
.equ SYS_DISKFREE, 18 ; devuelve los sectores libres (de 512 bytes)

; SYS_SPAWN acepta en r2 un texto de argumentos (hasta 63 caracteres) o 0.
; Todo programa arranca con r1 apuntando a sus argumentos.
