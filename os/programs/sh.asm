; sh: interprete de comandos minimo de PampaOS.
; Lee una linea, reconoce los comandos internos y, si no es ninguno,
; intenta ejecutar un programa con ese nombre y espera a que termine.

.include "os/lib/sys.inc"

.equ LINE_MAX, 62

start:
    LI r1, s_welcome
    CALL u_puts

prompt:
    LI r1, s_prompt
    CALL u_puts
    LI r8, linebuf            ; r8 = inicio de la linea
    LI r9, 0                  ; r9 = largo

read_key:
    LI r0, SYS_GETC
    SYSCALL
    CMPI r0, 10
    JEQ line_done
    CMPI r0, 8
    JEQ backspace
    CMPI r0, 32               ; ignora otros caracteres de control
    JLT read_key
    CMPI r0, 127              ; y suprimir
    JGE read_key
    CMPI r9, LINE_MAX
    JGE read_key
    ADD r2, r8, r9
    SB r0, [r2]
    ADDI r9, r9, 1
    MOV r1, r0
    CALL u_putc               ; eco
    JMP read_key

backspace:
    CMPI r9, 0
    JEQ read_key
    ADDI r9, r9, -1
    LI r1, 8
    CALL u_putc
    JMP read_key

line_done:
    ADD r2, r8, r9
    LI r3, 0
    SB r3, [r2]
    LI r1, 10
    CALL u_putc
    CMPI r9, 0
    JEQ prompt

    ; Corta la linea en el primer espacio: r8 = comando, r10 = argumentos.
    MOV r1, r8
    CALL u_split
    MOV r10, r0
    MOV r1, r8
    LI r2, c_ayuda
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_ayuda
    MOV r1, r8
    LI r2, c_ps
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_ps
    MOV r1, r8
    LI r2, c_mem
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_mem
    MOV r1, r8
    LI r2, c_tics
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_tics
    MOV r1, r8
    LI r2, c_bg
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_bg
    MOV r1, r8
    LI r2, c_matar
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_matar

    ; No es un comando interno: se busca en el disco un programa con ese
    ; nombre y se ejecuta en primer plano con el resto de la linea.
    MOV r1, r8
    MOV r2, r10
    LI r0, SYS_SPAWN
    SYSCALL
    CMPI r0, 0
    JLT not_found
    MOV r1, r0
    LI r0, SYS_WAIT
    SYSCALL
    JMP prompt

not_found:
    LI r1, s_not_found
    CALL u_puts
    JMP prompt

do_ayuda:
    LI r1, s_help
    CALL u_puts
    JMP prompt

do_ps:
    LI r0, SYS_PS
    SYSCALL
    JMP prompt

do_mem:
    LI r0, SYS_MEMFREE
    SYSCALL
    MOV r1, r0
    CALL u_putdec
    LI r1, s_mem
    CALL u_puts
    JMP prompt

do_tics:
    LI r0, SYS_TICKS
    SYSCALL
    MOV r1, r0
    CALL u_putdec
    LI r1, s_tics
    CALL u_puts
    JMP prompt

do_bg:
    MOV r1, r10               ; "NOMBRE argumentos"
    CALL u_split
    MOV r2, r0
    MOV r1, r10
    LI r0, SYS_SPAWN
    SYSCALL
    CMPI r0, 0
    JLT not_found
    MOV r11, r0
    LI r1, s_bg1
    CALL u_puts
    MOV r1, r11
    CALL u_putdec
    LI r1, s_bg2
    CALL u_puts
    JMP prompt

do_matar:
    MOV r1, r10
    CALL u_atoi
    MOV r1, r0
    LI r0, SYS_KILL
    SYSCALL
    CMPI r0, 0
    JEQ prompt
    LI r1, s_kill_err
    CALL u_puts
    JMP prompt

.include "os/lib/ulib.inc"

c_ayuda:  .asciz "ayuda"
c_ps:     .asciz "ps"
c_mem:    .asciz "mem"
c_tics:   .asciz "tics"
c_bg:     .asciz "bg"
c_matar:  .asciz "matar"

s_welcome:   .asciz "Escribi 'ayuda' para ver los comandos.\n"
s_prompt:    .asciz "pampa> "
s_not_found: .asciz "no existe ese comando o programa\n"
s_mem:       .asciz " bytes libres\n"
s_tics:      .asciz " tics desde el arranque\n"
s_bg1:       .asciz "[pid "
s_bg2:       .asciz "] en segundo plano\n"
s_kill_err:  .asciz "no se pudo terminar ese proceso\n"
s_help:
    .ascii "Comandos internos:\n"
    .ascii "  ayuda       muestra esta lista\n"
    .ascii "  ps          procesos en ejecucion\n"
    .ascii "  mem         memoria libre del kernel\n"
    .ascii "  tics        tics del temporizador\n"
    .ascii "  bg NOMBRE   ejecuta un programa en segundo plano\n"
    .ascii "  matar PID   termina un proceso\n"
    .ascii "Cualquier otra palabra ejecuta el programa del disco con ese nombre:\n"
    .ascii "  ls                 archivos del disco\n"
    .ascii "  cat ARCHIVO        muestra un archivo\n"
    .ascii "  escribir ARCHIVO TEXTO\n"
    .ascii "  cp ORIGEN DESTINO  copia un archivo\n"
    .ascii "  rm ARCHIVO         borra un archivo\n"
    .ascii "  df                 espacio libre en el disco\n"
    .ascii "  hola, contar, primos, crash, bucle\n"
    .ascii "Escritos en Pampa, el lenguaje de PampaOS:\n"
    .ascii "  fib                numeros de Fibonacci\n"
    .ascii "  wc ARCHIVO         cuenta lineas, palabras y bytes\n"
    .ascii "  adivina            un juego\n"
    .ascii "  dibujo             pintar con el raton en la pantalla grafica\n"
    .ascii "Con ventana (van con bg adelante, y se pueden abrir varios):\n"
    .ascii "  bg contador        botones que suman y restan\n"
    .ascii "  bg reloj           cuenta los tics\n"
    .ascii "  bg editor ARCHIVO  editor de texto (Esc devuelve el teclado)\n"
    .ascii "Herramientas (solas, dicen como se usan):\n"
    .ascii "  vc                 versiones guardadas de un archivo\n"
    .ascii "  paq lista          paquetes: paq instalar NOMBRE, paq quitar NOMBRE\n"
    .ascii "  bd                 base de datos: tablas con filas (salir termina)\n"
    .ascii "  resumen ARCHIVO    resumen (hash) del archivo\n"
    .ascii "  cifra              cifra y recupera archivos con una clave\n"
    .ascii "  cadena             cadena de bloques: cadena agregar TEXTO, cadena ver\n"
    .ascii "Juegos (flechas o WASD, espacio, Esc sale):\n"
    .ascii "  tero               un tero junta huevos y esquiva zorros\n"
    .ascii "Red (la otra maquina es la 2):\n"
    .ascii "  navegador 2/       navegador web; navegador solo dice como se usa\n"
    .ascii "  bg servidor        servidor web: entrega los archivos del disco\n"
    .asciz "Ctrl+C corta el programa en primer plano.\n"

linebuf: .space 64
